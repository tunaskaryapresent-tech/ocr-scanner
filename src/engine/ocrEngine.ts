import type { Block, Word, Worker } from 'tesseract.js';
import type { OcrLanguage, OcrProgress, OcrResult, OcrWordBox } from '../types/ocr';
import { buildStructuredDocumentFromOcr } from '../utils/layoutReconstructor';
import { preprocessCanvasForOcr, rotateCanvasByQuarterTurns } from './ocrPreprocessing';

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

interface PositionedLine {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  height: number;
  words: { text: string; x0: number; y0: number; x1: number; y1: number; confidence: number }[];
}

/**
 * Reconstructs faithful reading-order text, paragraphs, line breaks, and table columns
 * directly from geometric word bounding boxes without merging lines into a single wall of text.
 */
function reconstructReadingOrderText(lines: PositionedLine[]): {
  text: string;
  lowConfidenceCount: number;
} {
  if (lines.length === 0) return { text: '', lowConfidenceCount: 0 };

  // Sort strictly top-to-bottom, merging same-row split columns into one visual row!
  const heights = lines.map((l) => l.height).sort((a, b) => a - b);
  const medianH = Math.max(12, heights[Math.floor(heights.length / 2)] || 22);

  const sorted = [...lines].sort((a, b) => {
    const ay = (a.y0 + a.y1) * 0.5;
    const by = (b.y0 + b.y1) * 0.5;
    if (Math.abs(ay - by) > medianH * 0.55) return ay - by;
    return a.x0 - b.x0;
  });

  // Group horizontally aligned visual lines (crucial for tables & key-value forms!)
  const visualRows: {
    yTop: number;
    yBot: number;
    height: number;
    words: PositionedLine['words'];
  }[] = [];

  for (const ln of sorted) {
    const cy = (ln.y0 + ln.y1) * 0.5;
    const last = visualRows[visualRows.length - 1];
    if (last) {
      const lastCy = (last.yTop + last.yBot) * 0.5;
      if (Math.abs(cy - lastCy) <= Math.max(8, medianH * 0.55)) {
        last.words.push(...ln.words);
        last.yTop = Math.min(last.yTop, ln.y0);
        last.yBot = Math.max(last.yBot, ln.y1);
        last.height = Math.max(last.height, ln.height);
        continue;
      }
    }
    visualRows.push({
      yTop: ln.y0,
      yBot: ln.y1,
      height: ln.height,
      words: [...ln.words],
    });
  }

  let lowConfidenceCount = 0;
  const outputLines: string[] = [];

  for (let r = 0; r < visualRows.length; r++) {
    const row = visualRows[r];
    row.words.sort((a, b) => a.x0 - b.x0);

    // Insert clean blank line for genuine paragraph breaks
    if (r > 0) {
      const prev = visualRows[r - 1];
      const vGap = row.yTop - prev.yBot;
      if (vGap > medianH * 1.18) {
        outputLines.push('');
      }
    }

    let lineStr = '';
    const colGapThreshold = Math.max(28, row.height * 2.15);

    for (let wIdx = 0; wIdx < row.words.length; wIdx++) {
      const wd = row.words[wIdx];
      const token = wd.text.trim();
      if (!token) continue;

      if (wd.confidence > 0 && wd.confidence < 52 && /[a-zA-Z0-9]{2,}/.test(token)) {
        lowConfidenceCount++;
      }

      if (wIdx === 0 || !lineStr) {
        lineStr = token;
      } else {
        const prevW = row.words[wIdx - 1];
        const hGap = wd.x0 - prevW.x1;
        // Preserve table columns with explicit wide spacing
        if (hGap >= colGapThreshold) {
          lineStr += '   ' + token;
        } else {
          lineStr += ' ' + token;
        }
      }
    }

    if (lineStr.trim()) {
      outputLines.push(lineStr.trim());
    }
  }

  return {
    text: cleanOcrText(outputLines.join('\n')),
    lowConfidenceCount,
  };
}

function extractLinesAndNormalizedWords(
  blocks: Block[] | null,
  pad: number,
  contentW: number,
  contentH: number,
): { lines: PositionedLine[]; wordsList: OcrWordBox[] } {
  const lines: PositionedLine[] = [];
  const wordsList: OcrWordBox[] = [];
  if (!blocks) return { lines, wordsList };

  const invW = 1 / Math.max(1, contentW);
  const invH = 1 / Math.max(1, contentH);

  for (const blk of blocks) {
    for (const para of blk.paragraphs || []) {
      for (const ln of para.lines || []) {
        const rawWords = (ln.words || []).filter((w: Word) => (w.text || '').trim().length > 0);
        if (rawWords.length === 0) continue;

        const mappedWords = rawWords.map((w: Word) => {
          const text = w.text.trim();
          const conf = Math.round(w.confidence || 0);
          wordsList.push({
            text,
            x0: Math.max(0, Math.min(1, (w.bbox.x0 - pad) * invW)),
            y0: Math.max(0, Math.min(1, (w.bbox.y0 - pad) * invH)),
            x1: Math.max(0, Math.min(1, (w.bbox.x1 - pad) * invW)),
            y1: Math.max(0, Math.min(1, (w.bbox.y1 - pad) * invH)),
            confidence: conf,
          });
          return {
            text,
            x0: w.bbox.x0,
            y0: w.bbox.y0,
            x1: w.bbox.x1,
            y1: w.bbox.y1,
            confidence: conf,
          };
        });

        lines.push({
          x0: ln.bbox.x0,
          y0: ln.bbox.y0,
          x1: ln.bbox.x1,
          y1: ln.bbox.y1,
          height: Math.max(10, ln.bbox.y1 - ln.bbox.y0),
          words: mappedWords,
        });
      }
    }
  }

  return { lines, wordsList };
}

/**
 * Attempts Native Android Google ML Kit Text Recognition (offline C++/NNAPI) for Latin languages
 * when running inside the KlikDo Android APK. Returns null on Web/PWA or unsupported scripts.
 */
async function tryNativeAndroidMlKitOcr(
  ocrCanvas: HTMLCanvasElement,
  language: OcrLanguage,
  pad: number,
  contentW: number,
  contentH: number,
): Promise<{
  text: string;
  wordsList: OcrWordBox[];
  lowConfidenceCount: number;
  confidence: number;
} | null> {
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
    if (parsed.error || !parsed.lines || parsed.lines.length === 0) return null;

    const invW = 1 / Math.max(1, contentW);
    const invH = 1 / Math.max(1, contentH);
    const wordsList: OcrWordBox[] = [];
    const positionedLines: PositionedLine[] = [];
    let confSum = 0;
    let confCount = 0;

    for (const ln of parsed.lines) {
      const mapped = (ln.words || [])
        .filter((w) => w.text?.trim())
        .map((w) => {
          const conf = typeof w.confidence === 'number' ? Math.round(w.confidence * 100) : 90;
          confSum += conf;
          confCount++;
          wordsList.push({
            text: w.text.trim(),
            x0: Math.max(0, Math.min(1, (w.x0 - pad) * invW)),
            y0: Math.max(0, Math.min(1, (w.y0 - pad) * invH)),
            x1: Math.max(0, Math.min(1, (w.x1 - pad) * invW)),
            y1: Math.max(0, Math.min(1, (w.y1 - pad) * invH)),
            confidence: conf,
          });
          return {
            text: w.text.trim(),
            x0: w.x0,
            y0: w.y0,
            x1: w.x1,
            y1: w.y1,
            confidence: conf,
          };
        });

      if (mapped.length > 0) {
        positionedLines.push({
          x0: ln.x0,
          y0: ln.y0,
          x1: ln.x1,
          y1: ln.y1,
          height: Math.max(10, ln.y1 - ln.y0),
          words: mapped,
        });
      }
    }

    const { text, lowConfidenceCount } = reconstructReadingOrderText(positionedLines);
    if (!text.trim()) return null;

    return {
      text,
      wordsList,
      lowConfidenceCount,
      confidence: confCount > 0 ? Math.round(confSum / confCount) : 92,
    };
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
  const mlKitRes = await tryNativeAndroidMlKitOcr(
    pre.canvas,
    language,
    pre.pad,
    pre.contentW,
    pre.contentH,
  );
  if (mlKitRes) {
    onProgress({ status: 'Menyusun tata letak & tabel (ML Kit Native)...', progress: 92 });
    const structured = await buildStructuredDocumentFromOcr(
      pre.canvas,
      null,
      mlKitRes.text,
      pre.pad,
    );
    const durationMs = Math.round(performance.now() - startedAt);
    onProgress({ status: 'Selesai', progress: 100 });
    activeProgressHandler = null;
    return {
      text: mlKitRes.text,
      wordsList: mlKitRes.wordsList,
      lowConfidenceCount: mlKitRes.lowConfidenceCount,
      engineUsed: 'mlkit',
      structured,
      confidence: mlKitRes.confidence,
      durationMs,
      language,
      words: countWords(mlKitRes.text),
      chars: mlKitRes.text.length,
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

  let bestCanvas = pre.canvas;
  let bestRes = await cachedWorker.recognize(pre.canvas, {}, { text: true, blocks: true });
  let bestConf = Math.round(bestRes.data.confidence || 0);
  let bestWordCount = countWords(bestRes.data.text || '');

  // Automatic Orientation Recovery: if text looks rotated/upside-down (very low confidence or <3 words),
  // check 180°, 90°, and 270° cleanly so rotated documents still extract accurately!
  if (runId === currentRunId && (bestConf < 44 || bestWordCount < 3)) {
    for (const angle of [180, 90, 270] as const) {
      if (runId !== currentRunId) break;
      onProgress({ status: `Memeriksa orientasi dokumen (${angle}°)...`, progress: 84 });
      const rotCanvas = rotateCanvasByQuarterTurns(pre.canvas, angle);
      const retry = await cachedWorker.recognize(rotCanvas, {}, { text: true, blocks: true });
      const retryConf = Math.round(retry.data.confidence || 0);
      const retryWords = countWords(retry.data.text || '');
      if (
        retryWords >= Math.max(3, bestWordCount) &&
        retryConf > bestConf + 14
      ) {
        bestCanvas = rotCanvas;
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

  const { lines, wordsList } = extractLinesAndNormalizedWords(
    bestRes.data.blocks,
    pre.pad,
    bestCanvas.width - pre.pad * 2,
    bestCanvas.height - pre.pad * 2,
  );

  const reconstructed =
    lines.length > 0
      ? reconstructReadingOrderText(lines)
      : { text: cleanOcrText(bestRes.data.text || ''), lowConfidenceCount: 0 };

  const text = reconstructed.text || cleanOcrText(bestRes.data.text || '');
  const structured = await buildStructuredDocumentFromOcr(
    bestCanvas,
    bestRes.data.blocks,
    text,
    pre.pad,
  );

  const durationMs = Math.round(performance.now() - startedAt);
  onProgress({ status: 'Selesai', progress: 100 });
  activeProgressHandler = null;

  return {
    text,
    wordsList,
    lowConfidenceCount: reconstructed.lowConfidenceCount,
    engineUsed: 'tesseract',
    structured,
    confidence: bestConf,
    durationMs,
    language,
    words: countWords(text),
    chars: text.length,
  };
}
