import { useCallback, useEffect, useRef, useState } from 'react';
import { ScanLine, History, Sun, Moon, Shield, AlertTriangle } from 'lucide-react';
import { CameraModal } from './components/CameraModal';
import { HistoryDrawer } from './components/HistoryDrawer';
import { ImageWorkspace } from './components/ImageWorkspace';
import { ResultPanel } from './components/ResultPanel';
import type {
  OcrLanguage,
  OcrProgress,
  OcrResult,
  PreprocessOptions,
  ScanHistoryItem,
} from './types/ocr';
import {
  createThumbnailDataUrl,
  loadImageFromSource,
  renderPreprocessedCanvas,
} from './utils/imagePreprocess';
import { cancelActiveOcr, cleanOcrText, runOcrOnCanvas } from './utils/ocrEngine';
import { createSampleDocumentDataUrl } from './utils/sampleGenerator';
import { loadHistory, loadTheme, saveHistory, saveTheme } from './utils/storage';

const DEFAULT_OPTIONS: PreprocessOptions = {
  filter: 'document',
  contrast: 15,
  rotation: 0,
  crop: null,
};

export default function App() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => loadTheme());
  const [imageElement, setImageElement] = useState<HTMLImageElement | null>(null);
  const [fileName, setFileName] = useState('');
  const [fileSize, setFileSize] = useState(0);
  const [options, setOptions] = useState<PreprocessOptions>(DEFAULT_OPTIONS);
  const [language, setLanguage] = useState<OcrLanguage>('ind+eng');

  const [isScanning, setIsScanning] = useState(false);
  const [progress, setProgress] = useState<OcrProgress | null>(null);
  const [text, setText] = useState('');
  const [resultMeta, setResultMeta] = useState<Omit<OcrResult, 'text'> | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const [isCameraOpen, setIsCameraOpen] = useState(false);
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [history, setHistory] = useState<ScanHistoryItem[]>(() => loadHistory());
  const [toast, setToast] = useState<string | null>(null);

  const objectUrlRef = useRef<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const notify = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2600);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    saveTheme(theme);
  }, [theme]);

  useEffect(() => {
    return () => {
      if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
      void cancelActiveOcr();
    };
  }, []);

  const loadFromFile = useCallback(
    async (file: File) => {
      setErrorBanner(null);
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
      }
      const url = URL.createObjectURL(file);
      objectUrlRef.current = url;

      try {
        const img = await loadImageFromSource(url);
        setImageElement(img);
        setFileName(file.name || 'gambar-clipboard.png');
        setFileSize(file.size);
        setOptions(DEFAULT_OPTIONS);
        notify('Gambar siap di-scan');
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : 'Gagal memuat gambar.');
      }
    },
    [notify],
  );

  // Global Ctrl+V clipboard image paste support
  useEffect(() => {
    const handlePaste = (event: ClipboardEvent) => {
      const items = event.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          const blob = item.getAsFile();
          if (blob) {
            event.preventDefault();
            const ext = item.type.split('/')[1] || 'png';
            const pastedFile = new File([blob], `clipboard-${Date.now()}.${ext}`, {
              type: item.type,
            });
            void loadFromFile(pastedFile);
            break;
          }
        }
      }
    };

    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [loadFromFile]);

  const handleLoadSample = async () => {
    setErrorBanner(null);
    const dataUrl = createSampleDocumentDataUrl();
    if (!dataUrl) return;
    try {
      const img = await loadImageFromSource(dataUrl);
      setImageElement(img);
      setFileName('contoh-nota-kopi.png');
      setFileSize(0);
      setOptions({ filter: 'grayscale', contrast: 10, rotation: 0, crop: null });
      notify('Dokumen contoh dimuat — klik Scan Teks Sekarang');
    } catch {
      setErrorBanner('Gagal membuat dokumen contoh.');
    }
  };

  const handleClearImage = () => {
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
    setImageElement(null);
    setFileName('');
    setFileSize(0);
    setOptions(DEFAULT_OPTIONS);
    setErrorBanner(null);
  };

  const handleStartScan = async () => {
    if (!imageElement || isScanning) return;

    setErrorBanner(null);
    setIsScanning(true);
    setProgress({ status: 'Menyiapkan gambar...', progress: 2 });

    try {
      const processedCanvas = renderPreprocessedCanvas(imageElement, options, 2200);
      const result = await runOcrOnCanvas(processedCanvas, language, (p) => setProgress(p));

      setText(result.text);
      setResultMeta({
        confidence: result.confidence,
        durationMs: result.durationMs,
        language: result.language,
        words: result.words,
        chars: result.chars,
      });

      if (result.text.trim()) {
        const entry: ScanHistoryItem = {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          timestamp: Date.now(),
          fileName: fileName || 'dokumen',
          language: result.language,
          text: result.text,
          confidence: result.confidence,
          thumbnail: createThumbnailDataUrl(processedCanvas),
        };
        setHistory((prev) => {
          const next = [entry, ...prev].slice(0, 20);
          saveHistory(next);
          return next;
        });
        notify(`Selesai! ${result.words} kata diekstrak (${result.confidence}%)`);
      } else {
        notify('Tidak ada teks terdeteksi. Coba ganti filter atau atur kontras.');
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        notify('Proses scan dibatalkan');
      } else {
        setErrorBanner(
          err instanceof Error
            ? `Gagal membaca teks: ${err.message}`
            : 'Terjadi kesalahan saat memproses OCR. Pastikan koneksi internet tersedia saat pertama kali mengunduh model bahasa.',
        );
      }
    } finally {
      setIsScanning(false);
      setProgress(null);
    }
  };

  const handleCancelScan = async () => {
    await cancelActiveOcr();
    setIsScanning(false);
    setProgress(null);
  };

  const handleSelectHistory = (item: ScanHistoryItem) => {
    setText(item.text);
    setResultMeta({
      confidence: item.confidence,
      durationMs: 0,
      language: item.language,
      words: item.text.trim() ? item.text.trim().split(/\s+/).length : 0,
      chars: item.text.length,
    });
    notify(`Memuat riwayat "${item.fileName}"`);
  };

  const handleDeleteHistory = (id: string) => {
    setHistory((prev) => {
      const next = prev.filter((item) => item.id !== id);
      saveHistory(next);
      return next;
    });
  };

  const handleClearHistory = () => {
    setHistory([]);
    saveHistory([]);
    notify('Semua riwayat dihapus');
  };

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand">
            <div className="brand-mark" aria-hidden="true">
              <ScanLine size={20} />
            </div>
            <div>
              <h1 className="brand-name">ScanRingan OCR</h1>
              <span className="brand-tag">Scanner Gambar ke Teks • Cepat & Privat</span>
            </div>
          </div>

          <div className="topbar-actions">
            <span className="privacy-pill" title="Semua gambar diproses langsung di browser Anda">
              <Shield size={13} />
              <span>100% di Browser</span>
            </span>

            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setIsHistoryOpen(true)}
            >
              <History size={15} />
              <span>Riwayat</span>
              {history.length > 0 && <span className="count-badge">{history.length}</span>}
            </button>

            <button
              type="button"
              className="icon-btn"
              onClick={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
              aria-label={theme === 'light' ? 'Aktifkan mode gelap' : 'Aktifkan mode terang'}
              title={theme === 'light' ? 'Mode Gelap' : 'Mode Terang'}
            >
              {theme === 'light' ? <Moon size={17} /> : <Sun size={17} />}
            </button>
          </div>
        </div>
      </header>

      <main className="main-content">
        {errorBanner && (
          <div className="error-banner" role="alert">
            <AlertTriangle size={16} />
            <span>{errorBanner}</span>
            <button type="button" onClick={() => setErrorBanner(null)} aria-label="Tutup pesan">
              ×
            </button>
          </div>
        )}

        <div className="workspace-grid">
          <ImageWorkspace
            imageElement={imageElement}
            fileName={fileName}
            fileSize={fileSize}
            options={options}
            language={language}
            isScanning={isScanning}
            progress={progress}
            onOptionsChange={setOptions}
            onLanguageChange={setLanguage}
            onFileSelect={(file) => void loadFromFile(file)}
            onOpenCamera={() => setIsCameraOpen(true)}
            onLoadSample={() => void handleLoadSample()}
            onClearImage={handleClearImage}
            onStartScan={() => void handleStartScan()}
            onCancelScan={() => void handleCancelScan()}
          />

          <ResultPanel
            text={text}
            resultMeta={resultMeta}
            isScanning={isScanning}
            onChangeText={setText}
            onCleanText={() => {
              const cleaned = cleanOcrText(text);
              setText(cleaned);
              notify('Spasi dan baris teks dirapikan');
            }}
            onClearText={() => {
              setText('');
              setResultMeta(null);
            }}
            onNotify={notify}
          />
        </div>
      </main>

      <footer className="app-footer">
        <p>
          Ditenagai <strong>Tesseract.js (WebAssembly)</strong> • Tanpa upload ke server • Siap
          deploy statis di <strong>Vercel</strong>
        </p>
      </footer>

      <CameraModal
        isOpen={isCameraOpen}
        onClose={() => setIsCameraOpen(false)}
        onCapture={(file) => void loadFromFile(file)}
      />

      <HistoryDrawer
        isOpen={isHistoryOpen}
        items={history}
        onClose={() => setIsHistoryOpen(false)}
        onSelect={handleSelectHistory}
        onDelete={handleDeleteHistory}
        onClearAll={handleClearHistory}
      />

      {toast && (
        <div className="toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </div>
  );
}
