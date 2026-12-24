import { useEffect, useRef, useState } from 'react';
import {
  X,
  Upload,
  FileText,
  FileSpreadsheet,
  Download,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import { LANGUAGE_OPTIONS, type OcrLanguage, type OcrProgress } from '../types/ocr';
import { exportStructuredLayoutToWord } from '../utils/layoutReconstructor';
import {
  documentToRows,
  exportStructuredDocumentToExcel,
  extractPdfDocument,
  type ExtractedPdfPage,
} from '../utils/officeConverter';
import { useBackButton } from '../utils/backButton';
import { applyPageTextEdits, pagesToText } from '../utils/structuredText';

interface PdfConverterSheetProps {
  isOpen: boolean;
  defaultLanguage: OcrLanguage;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

export function PdfConverterSheet({
  isOpen,
  defaultLanguage,
  onClose,
  onNotify,
}: PdfConverterSheetProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [outputName, setOutputName] = useState('');
  const [language, setLanguage] = useState<OcrLanguage>(defaultLanguage);
  const [pages, setPages] = useState<ExtractedPdfPage[]>([]);
  const [editedText, setEditedText] = useState<string | null>(null);
  const [previewTab, setPreviewTab] = useState<'word' | 'excel'>('word');
  const [mergeSheets, setMergeSheets] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [progress, setProgress] = useState<OcrProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState<'word' | 'excel' | null>(null);

  useEffect(() => {
    if (isOpen) {
      setLanguage(defaultLanguage);
      setError(null);
    }
  }, [isOpen, defaultLanguage]);

  useBackButton(isOpen, () => {
    if (!isProcessing) onClose();
  });

  if (!isOpen) return null;

  const processFile = async (file: File, lang: OcrLanguage) => {
    setPdfFile(file);
    setOutputName(file.name.replace(/\.pdf$/i, ''));
    setError(null);
    setPages([]);
    setEditedText(null);
    setIsProcessing(true);
    setProgress({ status: 'Membuka file PDF...', progress: 5 });

    try {
      const extracted = await extractPdfDocument(file, lang, (p) => setProgress(p));
      setPages(extracted);
      const ocrCount = extracted.filter((p) => p.source === 'ocr').length;
      onNotify(
        ocrCount > 0
          ? `${extracted.length} halaman diekstrak (${ocrCount} halaman via OCR)`
          : `${extracted.length} halaman PDF berhasil diekstrak`,
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Gagal membaca file PDF. Pastikan file tidak terenkripsi password.',
      );
    } finally {
      setIsProcessing(false);
      setProgress(null);
    }
  };

  const baseName =
    outputName.trim().replace(/\.(docx|xlsx|pdf)$/i, '') ||
    (pdfFile?.name || 'hasil-konversi').replace(/\.pdf$/i, '');

  // Text edits apply to both files; the pages stay as read until then, so nothing drifts while typing
  const originalDocs = pages.map((p) => p.structured);
  const combinedWordText =
    editedText ?? (originalDocs.length > 0 ? pagesToText(originalDocs) : '');
  const docs =
    editedText === null || originalDocs.length === 0
      ? originalDocs
      : applyPageTextEdits(originalDocs, editedText);

  const handleDownloadWord = async () => {
    if (pages.length === 0) return;
    setExporting('word');
    try {
      await exportStructuredLayoutToWord(docs, baseName);
      onNotify(`Berhasil unduh ${baseName}.docx`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membuat file Word.');
    } finally {
      setExporting(null);
    }
  };

  const handleDownloadExcel = async () => {
    if (pages.length === 0) return;
    setExporting('excel');
    try {
      await exportStructuredDocumentToExcel(docs, baseName, mergeSheets);
      onNotify(`Berhasil unduh ${baseName}.xlsx`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membuat file Excel.');
    } finally {
      setExporting(null);
    }
  };

  const previewRows = docs.flatMap(documentToRows).slice(0, 40);
  const previewMaxCols = Math.max(1, ...previewRows.map((r) => r.length));

  return (
    <div
      className="cs-sheet-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Konverter PDF ke Word dan Excel"
    >
      <div className="cs-sheet cs-sheet-tall cs-converter-sheet">
        <div className="cs-sheet-handle" aria-hidden="true" />

        <div className="cs-sheet-head">
          <div>
            <h3>PDF ke Word & Excel</h3>
            <p>Unggah file PDF (digital maupun hasil scan) → ekspor ke .DOCX atau .XLSX</p>
          </div>
          <button
            type="button"
            className="cs-icon-btn"
            onClick={onClose}
            disabled={isProcessing}
            aria-label="Tutup"
          >
            <X size={18} />
          </button>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept="application/pdf,.pdf"
          className="sr-only"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void processFile(f, language);
            e.target.value = '';
          }}
        />

        {error && (
          <div className="kd-error-banner" role="alert">
            <AlertTriangle size={15} />
            <span>{error}</span>
          </div>
        )}

        {!pdfFile ? (
          <div className="cs-pdf-drop">
            <div className="cs-pdf-drop-icons">
              <span className="cs-export-badge badge-word">
                <FileText size={22} />
              </span>
              <span className="cs-export-badge badge-excel">
                <FileSpreadsheet size={22} />
              </span>
            </div>
            <h4>Pilih File PDF untuk Dikonversi</h4>
            <p>
              PDF teks digital dibaca instan. PDF hasil scan otomatis diproses dengan OCR.
            </p>

            <div className="cs-pdf-lang-row">
              <select
                className="cs-select"
                value={language}
                onChange={(e) => setLanguage(e.target.value as OcrLanguage)}
                aria-label="Bahasa OCR fallback"
              >
                {LANGUAGE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    OCR: {opt.label}
                  </option>
                ))}
              </select>

              <button
                type="button"
                className="cs-btn cs-btn-primary"
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload size={16} />
                <span>Pilih File PDF</span>
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="cs-file-pill-bar">
              <div className="cs-file-pill-info">
                <CheckCircle2 size={16} className="cs-teal-icon" />
                <strong>{pdfFile.name}</strong>
                {pages.length > 0 && <span>({pages.length} hal)</span>}
              </div>
              <button
                type="button"
                className="cs-btn cs-btn-ghost cs-btn-sm"
                disabled={isProcessing}
                onClick={() => fileInputRef.current?.click()}
              >
                <RefreshCw size={13} />
                <span>Ganti PDF</span>
              </button>
            </div>

            {isProcessing && progress && (
              <div className="cs-progress">
                <div className="cs-progress-meta">
                  <span>{progress.status}</span>
                  <strong>{progress.progress}%</strong>
                </div>
                <div className="cs-progress-track">
                  <div className="cs-progress-fill" style={{ width: `${progress.progress}%` }} />
                </div>
              </div>
            )}

            {!isProcessing && pages.length > 0 && (
              <>
                <div className="cs-conv-tabs" role="tablist">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={previewTab === 'word'}
                    className={`cs-conv-tab ${previewTab === 'word' ? 'active' : ''}`}
                    onClick={() => setPreviewTab('word')}
                  >
                    <FileText size={15} />
                    <span>Pratinjau Word (.docx)</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={previewTab === 'excel'}
                    className={`cs-conv-tab ${previewTab === 'excel' ? 'active' : ''}`}
                    onClick={() => setPreviewTab('excel')}
                  >
                    <FileSpreadsheet size={15} />
                    <span>Pratinjau Tabel Excel (.xlsx)</span>
                  </button>
                </div>

                {previewTab === 'word' ? (
                  <textarea
                    className="cs-ocr-textarea"
                    value={combinedWordText}
                    onChange={(e) => setEditedText(e.target.value)}
                    spellCheck={false}
                  />
                ) : (
                  <div className="cs-excel-preview-wrap">
                    <div className="cs-excel-table-scroll">
                      <table className="cs-excel-table">
                        <tbody>
                          {previewRows.map((row, rIdx) => (
                            <tr key={rIdx}>
                              {Array.from({ length: previewMaxCols }, (_, cIdx) => (
                                <td key={cIdx}>{row[cIdx] || ''}</td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    {pages.length > 1 && (
                      <label className="cs-check-opt">
                        <input
                          type="checkbox"
                          checked={mergeSheets}
                          onChange={(e) => setMergeSheets(e.target.checked)}
                        />
                        <span>Gabung semua halaman ke 1 Sheet Excel (default: 1 halaman = 1 sheet)</span>
                      </label>
                    )}
                  </div>
                )}

                <label className="cs-field">
                  <span>Nama Dokumen Hasil</span>
                  <input
                    type="text"
                    value={outputName}
                    onChange={(e) => setOutputName(e.target.value)}
                    placeholder="hasil-konversi"
                  />
                </label>

                <div className="cs-conv-actions">
                  <button
                    type="button"
                    className="cs-btn cs-btn-word"
                    disabled={exporting !== null}
                    onClick={() => void handleDownloadWord()}
                  >
                    <Download size={16} />
                    <span>{exporting === 'word' ? 'Membuat Word...' : 'Unduh Word (.docx)'}</span>
                  </button>

                  <button
                    type="button"
                    className="cs-btn cs-btn-excel"
                    disabled={exporting !== null}
                    onClick={() => void handleDownloadExcel()}
                  >
                    <Download size={16} />
                    <span>{exporting === 'excel' ? 'Membuat Excel...' : 'Unduh Excel (.xlsx)'}</span>
                  </button>
                </div>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
