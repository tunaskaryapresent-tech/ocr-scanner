import { useEffect, useMemo, useState } from 'react';
import {
  X,
  ScanText,
  Square,
  Copy,
  Download,
  Check,
  Wand2,
  FileText,
  FileSpreadsheet,
  FileType2,
  Languages,
  TriangleAlert,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  LANGUAGE_OPTIONS,
  type OcrLanguage,
  type OcrProgress,
  type StructuredOcrDocument,
} from '../types/ocr';
import {
  exportStructuredLayoutToPdf,
  exportStructuredLayoutToWord,
} from '../utils/layoutReconstructor';
import { countWords } from '../utils/ocrEngine';
import { exportStructuredDocumentToExcel } from '../utils/officeConverter';
import { exportOcrTextAsTxt } from '../utils/pdfBuilder';
import { applyTextEdits, documentFromText, documentToText } from '../utils/structuredText';
import { hasPrintedPage } from '../utils/wordPage';
import { OcrPageView } from './OcrPageView';

export interface OcrPanelProps {
  docTitle: string;
  text: string;
  structuredDoc?: StructuredOcrDocument | null;
  confidence: number | null;
  lowConfidenceCount?: number;
  language: OcrLanguage;
  isScanning: boolean;
  progress: OcrProgress | null;
  /** The page that is being read, or was read last */
  pageImage?: string;
  canScan: boolean;
  totalPages: number;
  isPro: boolean;
  onLanguageChange: (lang: OcrLanguage) => void;
  onStartScan: () => void;
  onStartBatchScan: () => void;
  onCancelScan: () => void;
  onChangeText: (val: string) => void;
  onCleanText: () => void;
  onDocumentExported: () => void;
  onRequirePro: (reason: string) => void;
  onClose: () => void;
  onNotify: (msg: string, systemTitle?: string) => void;
}

interface OcrSheetProps extends OcrPanelProps {
  isOpen: boolean;
}

export function OcrSheet({ isOpen, ...panel }: OcrSheetProps) {
  if (!isOpen) return null;
  return (
    <div className="cs-sheet-backdrop" role="dialog" aria-modal="true" aria-label="Ekstrak Teks OCR">
      <div className="cs-sheet kd-ocr-sheet">
        <div className="cs-sheet-handle" aria-hidden="true" />
        <OcrPanel {...panel} />
      </div>
    </div>
  );
}

type OcrView = 'result' | 'scan' | 'text';

const STEPS = [
  { label: 'Menyiapkan', until: 10 },
  { label: 'Membaca tulisan', until: 95 },
  { label: 'Menyusun tata letak', until: 101 },
];

/** Reading and correcting the text of a page, in the sheet or beside the page */
export function OcrPanel({
  docTitle,
  text,
  structuredDoc,
  confidence,
  lowConfidenceCount = 0,
  language,
  isScanning,
  progress,
  pageImage,
  canScan,
  totalPages,
  isPro,
  onLanguageChange,
  onStartScan,
  onStartBatchScan,
  onCancelScan,
  onChangeText,
  onCleanText,
  onDocumentExported,
  onRequirePro,
  onClose,
  onNotify,
}: OcrPanelProps) {
  const [copied, setCopied] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [savingFormat, setSavingFormat] = useState<'pdf' | 'word' | 'excel' | null>(null);

  const [chosenView, setView] = useState<OcrView>('result');

  useEffect(() => () => window.speechSynthesis?.cancel(), []);


  const words = countWords(text);

  const editedDoc = useMemo(
    () => (structuredDoc && structuredDoc.blocks.length > 0 ? applyTextEdits(structuredDoc, text) : null),
    [structuredDoc, text],
  );
  const pageDoc = editedDoc && hasPrintedPage(editedDoc) ? editedDoc : null;
  const hasText = Boolean(text.trim());
  const views: { id: OcrView; label: string }[] = [
    ...(pageDoc ? [{ id: 'result' as const, label: 'Hasil' }] : []),
    { id: 'text', label: 'Teks' },
    ...(pageImage ? [{ id: 'scan' as const, label: 'Asli' }] : []),
  ];
  const view = views.some((v) => v.id === chosenView) ? chosenView : views[0].id;
  const step = STEPS.findIndex((s) => (progress?.progress ?? 0) < s.until);

  // Exports always contain the text as the user corrected it, in the layout read from the page
  const getExportDocument = () => editedDoc ?? documentFromText(text);

  const handleToggleSpeak = () => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      onNotify('Perangkat ini tidak mendukung fitur baca suara.');
      return;
    }
    if (isSpeaking) {
      window.speechSynthesis.cancel();
      setIsSpeaking(false);
      return;
    }
    const clean = text.trim();
    if (!clean) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(clean.slice(0, 4000));
    utter.lang = language === 'eng' ? 'en-US' : language === 'jpn' ? 'ja-JP' : language === 'ara' ? 'ar-SA' : 'id-ID';
    utter.rate = 1.0;
    utter.onend = () => setIsSpeaking(false);
    utter.onerror = () => setIsSpeaking(false);
    setIsSpeaking(true);
    window.speechSynthesis.speak(utter);
  };

  const handleCopy = async () => {
    if (!text.trim()) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      onNotify('Teks disalin ke clipboard');
      setTimeout(() => setCopied(false), 1800);
    } catch {
      onNotify('Salin manual menggunakan Ctrl+C');
    }
  };

  const handleExportTextPdf = async () => {
    if (!isPro) {
      onClose();
      onRequirePro(
        'Ekspor OCR Tata Letak (Kop Surat, Garis & Tabel) ke PDF Rapi adalah fitur KlikDo Pro.',
      );
      return;
    }
    if (!text.trim()) return;
    setSavingFormat('pdf');
    try {
      const name = `${docTitle.trim() || 'KlikDo'}-rapi`;
      await exportStructuredLayoutToPdf(getExportDocument(), name);
      onNotify('PDF Rapi (Kop Surat, Garis & Tata Letak) berhasil diunduh');
      onDocumentExported();
    } catch {
      onNotify('Gagal membuat PDF.');
    } finally {
      setSavingFormat(null);
    }
  };

  const handleExportWord = async () => {
    if (!isPro) {
      onClose();
      onRequirePro(
        'Ekspor OCR Tata Letak (Kop Surat, Garis & Tabel) ke Word (.docx) adalah fitur KlikDo Pro.',
      );
      return;
    }
    if (!text.trim()) return;
    setSavingFormat('word');
    try {
      const name = docTitle.trim() || 'KlikDo-Dokumen';
      await exportStructuredLayoutToWord(getExportDocument(), name);
      onNotify('Word (.docx) dengan tata letak & tabel berhasil diunduh');
      onDocumentExported();
    } catch {
      onNotify('Gagal membuat file Word.');
    } finally {
      setSavingFormat(null);
    }
  };

  const handleExportExcel = async () => {
    if (!isPro) {
      onClose();
      onRequirePro('Ekspor tabel OCR ke Excel (.xlsx) adalah fitur KlikDo Pro.');
      return;
    }
    if (!text.trim()) return;
    setSavingFormat('excel');
    try {
      await exportStructuredDocumentToExcel([getExportDocument()], docTitle.trim() || 'ocr-tabel');
      onDocumentExported();
      onNotify('File Excel (.xlsx) berhasil diunduh');
    } catch {
      onNotify('Gagal membuat file Excel.');
    } finally {
      setSavingFormat(null);
    }
  };

  const isBusy = !hasText || savingFormat !== null;
  const formats = [
    { id: 'word', label: 'Word', hint: '.docx', icon: FileText, onSave: handleExportWord },
    { id: 'excel', label: 'Excel', hint: '.xlsx', icon: FileSpreadsheet, onSave: handleExportExcel },
    { id: 'pdf', label: 'PDF', hint: 'rapi', icon: FileType2, onSave: handleExportTextPdf },
  ] as const;

  return (
    <>
      <div className="cs-sheet-head">
        <div>
          <h3>Kenali Teks (OCR)</h3>
          {!hasText && <p>Ubah halaman ini menjadi Word, Excel, atau teks yang bisa diedit.</p>}
        </div>
        <button type="button" className="cs-icon-btn" onClick={onClose} aria-label="Tutup OCR">
          <X size={18} />
        </button>
      </div>

      {isScanning ? (
        <div className="kd-ocr-reading" aria-live="polite">
          <div className="kd-ocr-reading-page">
            {pageImage ? <img src={pageImage} alt="" /> : <ScanText size={44} aria-hidden="true" />}
            <span className="kd-ocr-beam" aria-hidden="true" />
          </div>
          <div className="cs-progress">
            <div className="cs-progress-meta">
              <span>{progress?.status || 'Menyiapkan dokumen...'}</span>
              <strong>{progress?.progress ?? 0}%</strong>
            </div>
            <div className="cs-progress-track">
              <div className="cs-progress-fill" style={{ width: `${progress?.progress ?? 0}%` }} />
            </div>
            <ol className="kd-ocr-steps">
              {STEPS.map((s, i) => (
                <li key={s.label} className={i < step ? 'done' : i === step ? 'active' : ''}>
                  {i < step ? <Check size={13} aria-hidden="true" /> : <i aria-hidden="true">{i + 1}</i>}
                  <span>{s.label}</span>
                </li>
              ))}
            </ol>
          </div>
          <button type="button" className="cs-btn cs-btn-secondary" onClick={onCancelScan}>
            <Square size={15} />
            <span>Batal</span>
          </button>
        </div>
      ) : (
        <>
          <div className="cs-ocr-bar">
            <label className="kd-ocr-language">
              <Languages size={16} aria-hidden="true" />
              <select
                className="cs-select"
                value={language}
                onChange={(e) => onLanguageChange(e.target.value as OcrLanguage)}
                aria-label="Bahasa OCR"
              >
                {LANGUAGE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
            <div className="cs-ocr-action-pair">
              <button
                type="button"
                className={`cs-btn ${hasText ? 'cs-btn-secondary' : 'cs-btn-primary'}`}
                onClick={onStartScan}
                disabled={!canScan}
              >
                <ScanText size={16} />
                <span>{hasText ? 'Baca Ulang' : 'Baca Tulisan'}</span>
              </button>
              {canScan && totalPages > 1 && (
                <button
                  type="button"
                  className="cs-btn cs-btn-secondary"
                  onClick={onStartBatchScan}
                  title="Baca semua halaman sekaligus"
                >
                  <span>Semua ({totalPages})</span>
                </button>
              )}
            </div>
          </div>

          {hasText ? (
            <>
              <div className="kd-ocr-viewbar">
                {views.length > 1 && (
                  <div className="kd-ocr-views" role="tablist" aria-label="Tampilan">
                    {views.map((v) => (
                      <button
                        key={v.id}
                        type="button"
                        role="tab"
                        aria-selected={view === v.id}
                        onClick={() => setView(v.id)}
                      >
                        {v.label}
                      </button>
                    ))}
                  </div>
                )}
                <span className="kd-ocr-facts">
                  {words} kata{confidence !== null ? ` • akurasi ${confidence}%` : ''}
                </span>
              </div>

              {lowConfidenceCount > 0 && view !== 'scan' && (
                <div className="kd-ocr-check">
                  <TriangleAlert size={15} aria-hidden="true" />
                  <span>
                    {lowConfidenceCount} kata kurang jelas
                    {view === 'result' ? ', ditandai kuning.' : '.'} Mohon dicek sebelum disimpan.
                  </span>
                </div>
              )}

              {view === 'result' && pageDoc && (
                <OcrPageView doc={pageDoc} onChangeDoc={(doc) => onChangeText(documentToText(doc))} />
              )}
              {view === 'scan' && (
                <div className="kd-ocr-paper-scroll">
                  <img className="kd-ocr-paper" src={pageImage} alt="Halaman asli" />
                </div>
              )}
              {view === 'text' && (
                <textarea
                  className="cs-ocr-textarea"
                  value={text}
                  onChange={(e) => onChangeText(e.target.value)}
                  aria-label="Teks hasil OCR"
                  spellCheck={false}
                />
              )}
            </>
          ) : (
            <div className="kd-ocr-empty">
              {pageImage && <img src={pageImage} alt="" />}
              <strong>Belum ada teks</strong>
              <p>
                {canScan
                  ? 'Tekan "Baca Tulisan". Tata letak, tabel, dan jenis hurufnya ikut dikenali.'
                  : 'Buka sebuah halaman dulu untuk membaca tulisannya.'}
              </p>
            </div>
          )}

          {hasText && (
            <div className="kd-ocr-save">
              <div className="kd-ocr-formats">
                {formats.map(({ id, label, hint, icon: Icon, onSave }) => (
                  <button
                    key={id}
                    type="button"
                    className="kd-ocr-format"
                    onClick={() => void onSave()}
                    disabled={isBusy}
                    aria-label={`Simpan sebagai ${label}${isPro ? '' : ' (Pro)'}`}
                  >
                    <Icon size={20} aria-hidden="true" />
                    <span>
                      <strong>{savingFormat === id ? 'Membuat...' : label}</strong>
                      <small>{hint}</small>
                    </span>
                    {!isPro && <em className="kd-pro-pill">PRO</em>}
                  </button>
                ))}
              </div>
              <div className="cs-ocr-footer">
                <button type="button" className="cs-btn cs-btn-ghost cs-btn-sm" onClick={handleCopy}>
                  {copied ? <Check size={14} /> : <Copy size={14} />}
                  <span>{copied ? 'Tersalin' : 'Salin'}</span>
                </button>
                <button
                  type="button"
                  className="cs-btn cs-btn-ghost cs-btn-sm"
                  onClick={() => {
                    exportOcrTextAsTxt(text, docTitle.trim() || 'KlikDo-OCR');
                    onNotify('File teks (.txt) berhasil diunduh');
                  }}
                  title="Unduh teks OCR sebagai file .txt"
                >
                  <Download size={14} />
                  <span>TXT</span>
                </button>
                <button
                  type="button"
                  className={`cs-btn cs-btn-sm ${isSpeaking ? 'cs-btn-danger' : 'cs-btn-ghost'}`}
                  onClick={handleToggleSpeak}
                  title="Dengarkan isi teks dokumen"
                >
                  {isSpeaking ? <VolumeX size={14} /> : <Volume2 size={14} />}
                  <span>{isSpeaking ? 'Stop' : 'Dengar'}</span>
                </button>
                {view === 'text' && (
                  <button type="button" className="cs-btn cs-btn-ghost cs-btn-sm" onClick={onCleanText}>
                    <Wand2 size={14} />
                    <span>Rapikan</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </>
  );
}
