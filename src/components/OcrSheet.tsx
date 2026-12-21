import { useEffect, useState } from 'react';
import {
  X,
  ScanText,
  Square,
  Copy,
  Check,
  Wand2,
  FilePenLine,
  FileText,
  FileSpreadsheet,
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
import {
  exportPlainTextToExcelXlsx,
  exportPlainTextToWordDocx,
} from '../utils/officeConverter';
import {
  exportOcrTextAsTxt,
  exportPureEditableTextPdf,
} from '../utils/pdfBuilder';

interface OcrSheetProps {
  isOpen: boolean;
  docTitle: string;
  text: string;
  structuredDoc?: StructuredOcrDocument | null;
  confidence: number | null;
  lowConfidenceCount?: number;
  language: OcrLanguage;
  isScanning: boolean;
  progress: OcrProgress | null;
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

export function OcrSheet({
  isOpen,
  docTitle,
  text,
  structuredDoc,
  confidence,
  lowConfidenceCount = 0,
  language,
  isScanning,
  progress,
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
}: OcrSheetProps) {
  const [copied, setCopied] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [savingFormat, setSavingFormat] = useState<'pdf' | 'word' | 'excel' | null>(null);

  useEffect(() => {
    if (!isOpen && typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
      setIsSpeaking(false);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const words = countWords(text);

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
    if (!text.trim() && !structuredDoc) return;
    setSavingFormat('pdf');
    try {
      const name = `${docTitle.trim() || 'KlikDo'}-rapi`;
      if (structuredDoc && structuredDoc.blocks.length > 0) {
        await exportStructuredLayoutToPdf(structuredDoc, name);
        onNotify('PDF Rapi (Kop Surat, Garis & Tata Letak) berhasil diunduh');
      } else {
        await exportPureEditableTextPdf(text, {
          fileName: name,
          title: docTitle.trim() || 'Dokumen OCR',
          fontSize: 11,
          pageSize: 'a4',
        });
        onNotify('PDF Teks Editable berhasil diunduh');
      }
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
    if (!text.trim() && !structuredDoc) return;
    setSavingFormat('word');
    try {
      const name = docTitle.trim() || 'KlikDo-Dokumen';
      if (structuredDoc && structuredDoc.blocks.length > 0) {
        await exportStructuredLayoutToWord(structuredDoc, name);
        onNotify('Word (.docx) dengan Kop Surat, Garis & Tabel berhasil diunduh');
      } else {
        await exportPlainTextToWordDocx(text, name);
        onNotify('File Word (.docx) berhasil diunduh');
      }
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
      await exportPlainTextToExcelXlsx(text, docTitle.trim() || 'ocr-tabel');
      onDocumentExported();
      onNotify('File Excel (.xlsx) berhasil diunduh');
    } catch {
      onNotify('Gagal membuat file Excel.');
    } finally {
      setSavingFormat(null);
    }
  };

  return (
    <div className="cs-sheet-backdrop" role="dialog" aria-modal="true" aria-label="Ekstrak Teks OCR">
      <div className="cs-sheet cs-sheet-tall">
        <div className="cs-sheet-handle" aria-hidden="true" />

        <div className="cs-sheet-head">
          <div>
            <h3>Kenali Teks (OCR)</h3>
            <p>
              {words > 0
                ? `${words} kata${confidence !== null ? ` • Akurasi ${confidence}%` : ''} — bisa langsung diedit`
                : 'Ekstrak teks dari hasil scan untuk disalin atau dijadikan PDF editable'}
            </p>
          </div>
          <button type="button" className="cs-icon-btn" onClick={onClose} aria-label="Tutup OCR">
            <X size={18} />
          </button>
        </div>

        <div className="cs-ocr-bar">
          <select
            className="cs-select"
            value={language}
            disabled={isScanning}
            onChange={(e) => onLanguageChange(e.target.value as OcrLanguage)}
            aria-label="Bahasa OCR"
          >
            {LANGUAGE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          {isScanning ? (
            <button type="button" className="cs-btn cs-btn-danger" onClick={onCancelScan}>
              <Square size={15} />
              <span>Batal</span>
            </button>
          ) : (
            <div className="cs-ocr-action-pair">
              <button
                type="button"
                className="cs-btn cs-btn-primary"
                onClick={onStartScan}
                disabled={!canScan}
              >
                <ScanText size={16} />
                <span>{text.trim() ? 'Scan Ulang' : 'Ekstrak Teks'}</span>
              </button>
              {canScan && totalPages > 1 && (
                <button
                  type="button"
                  className="cs-btn cs-btn-secondary"
                  onClick={onStartBatchScan}
                  title="Ekstrak OCR untuk semua halaman sekaligus"
                >
                  <span>Semua ({totalPages})</span>
                </button>
              )}
            </div>
          )}
        </div>

        {isScanning && progress && (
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

        {structuredDoc && structuredDoc.blocks.length > 0 && !isScanning && (
          <div className="kd-layout-detected-pill">
            Tata letak terdeteksi:
            {structuredDoc.hasKopSurat ? ' Kop Surat •' : ''}
            {structuredDoc.ruleCount > 0 ? ` ${structuredDoc.ruleCount} Garis •` : ''}
            {structuredDoc.tableCount > 0 ? ` ${structuredDoc.tableCount} Tabel •` : ''}
            {' '}siap ekspor Word & PDF Rapi!
            {lowConfidenceCount > 0
              ? ` (${lowConfidenceCount} kata kurang jelas — mohon periksa)`
              : ''}
          </div>
        )}
        {(!structuredDoc || structuredDoc.blocks.length === 0) &&
          lowConfidenceCount > 0 &&
          !isScanning && (
            <div className="kd-layout-detected-pill">
              Perhatian: {lowConfidenceCount} kata memiliki akurasi rendah — mohon periksa kembali
              teks di bawah sebelum disimpan.
            </div>
          )}

        <textarea
          className="cs-ocr-textarea"
          value={text}
          onChange={(e) => onChangeText(e.target.value)}
          placeholder={
            isScanning
              ? 'Sedang membaca karakter pada dokumen...'
              : 'Tekan tombol "Ekstrak Teks" di atas untuk mengambil tulisan dari halaman ini.'
          }
          spellCheck={false}
        />

        <div className="cs-ocr-footer">
          <div className="cs-ocr-footer-group">
            <button
              type="button"
              className="cs-btn cs-btn-ghost cs-btn-sm"
              onClick={onCleanText}
              disabled={!text.trim()}
            >
              <Wand2 size={14} />
              <span>Rapikan</span>
            </button>
            <button
              type="button"
              className={`cs-btn cs-btn-sm ${isSpeaking ? 'cs-btn-danger' : 'cs-btn-ghost'}`}
              onClick={handleToggleSpeak}
              disabled={!text.trim()}
              title="Dengarkan isi teks dokumen"
            >
              {isSpeaking ? <VolumeX size={14} /> : <Volume2 size={14} />}
              <span>{isSpeaking ? 'Stop' : 'Dengar'}</span>
            </button>
            <button
              type="button"
              className="cs-btn cs-btn-secondary cs-btn-sm"
              onClick={() => void handleExportWord()}
              disabled={!text.trim() || savingFormat !== null}
            >
              <FileText size={14} />
              <span>{savingFormat === 'word' ? '...' : 'Word'}</span>
              {!isPro && <em className="kd-pro-pill">PRO</em>}
            </button>
            <button
              type="button"
              className="cs-btn cs-btn-secondary cs-btn-sm"
              onClick={() => void handleExportExcel()}
              disabled={!text.trim() || savingFormat !== null}
            >
              <FileSpreadsheet size={14} />
              <span>{savingFormat === 'excel' ? '...' : 'Excel'}</span>
              {!isPro && <em className="kd-pro-pill">PRO</em>}
            </button>
          </div>

          <div className="cs-ocr-footer-group">
            <button
              type="button"
              className="cs-btn cs-btn-secondary cs-btn-sm"
              onClick={() => {
                exportOcrTextAsTxt(text, docTitle.trim() || 'KlikDo-OCR');
                onNotify('File teks (.txt) berhasil diunduh');
              }}
              disabled={!text.trim()}
              title="Unduh teks OCR sebagai file .txt"
            >
              <span>TXT</span>
            </button>
            <button
              type="button"
              className="cs-btn cs-btn-secondary cs-btn-sm"
              onClick={() => void handleExportTextPdf()}
              disabled={!text.trim() || savingFormat !== null}
            >
              <FilePenLine size={14} />
              <span>{savingFormat === 'pdf' ? '...' : 'PDF'}</span>
              {!isPro && <em className="kd-pro-pill">PRO</em>}
            </button>
            <button
              type="button"
              className="cs-btn cs-btn-primary cs-btn-sm"
              onClick={handleCopy}
              disabled={!text.trim()}
            >
              {copied ? <Check size={14} /> : <Copy size={14} />}
              <span>{copied ? 'Tersalin' : 'Salin'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
