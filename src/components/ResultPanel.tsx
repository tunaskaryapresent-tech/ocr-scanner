import { useState } from 'react';
import {
  Copy,
  Check,
  Download,
  Wand2,
  Trash2,
  Type,
  FileText,
  Clock,
  ShieldCheck,
  FileImage,
  FileCheck2,
  FilePenLine,
} from 'lucide-react';
import type { ScannedPage } from '../types/ocr';
import { countWords } from '../utils/ocrEngine';
import {
  exportHybridEditablePdf,
  exportPageAsJpg,
  exportPureEditableTextPdf,
  type PdfPageSize,
} from '../utils/pdfBuilder';

interface ResultPanelProps {
  pages: ScannedPage[];
  activePage: ScannedPage | null;
  text: string;
  confidence: number | null;
  durationMs: number | null;
  isScanning: boolean;
  onChangeText: (value: string) => void;
  onCleanText: () => void;
  onClearText: () => void;
  onNotify: (message: string) => void;
}

export function ResultPanel({
  pages,
  activePage,
  text,
  confidence,
  durationMs,
  isScanning,
  onChangeText,
  onCleanText,
  onClearText,
  onNotify,
}: ResultPanelProps) {
  const [activeTab, setActiveTab] = useState<'export' | 'text'>('export');
  const [copied, setCopied] = useState(false);
  const [monoFont, setMonoFont] = useState(false);
  const [docName, setDocName] = useState('dokumen-scan');
  const [pageSize, setPageSize] = useState<PdfPageSize>('a4');
  const [embedOcrLayer, setEmbedOcrLayer] = useState(true);
  const [pdfFontSize, setPdfFontSize] = useState(11);
  const [exportingType, setExportingType] = useState<string | null>(null);

  const words = countWords(text);
  const chars = text.length;

  const combinedAllText =
    pages.length > 1
      ? pages
          .map((p, i) => (p.ocrText.trim() ? `--- Halaman ${i + 1} ---\n${p.ocrText.trim()}` : ''))
          .filter(Boolean)
          .join('\n\n')
      : text;

  const handleCopy = async () => {
    if (!text.trim()) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      onNotify('Teks berhasil disalin ke clipboard');
      setTimeout(() => setCopied(false), 1800);
    } catch {
      onNotify('Gagal menyalin otomatis. Gunakan Ctrl+C pada kotak teks.');
    }
  };

  const handleDownloadJpg = async () => {
    if (!activePage) return;
    setExportingType('jpg');
    try {
      const base = docName.trim() || 'dokumen-scan';
      if (pages.length === 1) {
        await exportPageAsJpg(activePage, base, 0.94);
        onNotify('JPG jernih berhasil diunduh');
      } else {
        const idx = pages.findIndex((p) => p.id === activePage.id) + 1;
        await exportPageAsJpg(activePage, `${base}-hal-${idx}`, 0.94);
        onNotify(`Halaman ${idx} berhasil diunduh sebagai JPG jernih`);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal mengekspor JPG.');
    } finally {
      setExportingType(null);
    }
  };

  const handleDownloadHybridPdf = async () => {
    if (pages.length === 0) return;
    setExportingType('hybrid-pdf');
    try {
      await exportHybridEditablePdf(pages, {
        fileName: docName.trim() || 'dokumen-scan',
        pageSize,
        jpgQuality: 0.9,
        embedSearchableOcr: embedOcrLayer,
      });
      onNotify(`PDF Scan (${pages.length} halaman) berhasil diunduh`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal membuat PDF.');
    } finally {
      setExportingType(null);
    }
  };

  const handleDownloadEditableTextPdf = async () => {
    const content = combinedAllText.trim() || text.trim();
    if (!content) {
      onNotify('Jalankan "Ekstrak Teks (OCR)" dulu atau ketik teks pada tab Editor Teks.');
      setActiveTab('text');
      return;
    }
    setExportingType('text-pdf');
    try {
      await exportPureEditableTextPdf(content, {
        fileName: `${(docName.trim() || 'dokumen-scan').replace(/\.pdf$/i, '')}-editable`,
        title: docName.trim() || 'Dokumen Hasil Scan OCR',
        fontSize: pdfFontSize,
        pageSize: pageSize === 'letter' ? 'letter' : 'a4',
      });
      onNotify('PDF Teks Editable berhasil diunduh (bisa diedit di Word/Docs/PDF Editor)');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal membuat PDF teks.');
    } finally {
      setExportingType(null);
    }
  };

  const handleDownloadPlain = (format: 'txt' | 'md' | 'json') => {
    if (!text.trim()) return;
    const base = docName.trim() || 'scan-ocr';
    let content = text;
    let mime = 'text/plain;charset=utf-8';

    if (format === 'md') {
      content = `# ${base}\n\n${text}\n`;
      mime = 'text/markdown;charset=utf-8';
    } else if (format === 'json') {
      content = JSON.stringify(
        {
          exportedAt: new Date().toISOString(),
          confidence,
          words,
          chars,
          text,
        },
        null,
        2,
      );
      mime = 'application/json;charset=utf-8';
    }

    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${base}.${format}`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify(`Berhasil mengunduh .${format.toUpperCase()}`);
  };

  const confidenceLevel =
    confidence === null
      ? ''
      : confidence >= 80
        ? 'conf-high'
        : confidence >= 55
          ? 'conf-mid'
          : 'conf-low';

  return (
    <section className="panel result-panel">
      <div className="panel-header">
        <div>
          <h2 className="panel-title">Hasil & Ekspor Dokumen</h2>
          <p className="panel-subtitle">
            Simpan sebagai JPG jernih, PDF beranotasi, atau PDF teks yang bisa diedit ulang
          </p>
        </div>

        <div className="segmented-tabs" role="tablist" aria-label="Mode hasil">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'export'}
            className={`seg-tab ${activeTab === 'export' ? 'active' : ''}`}
            onClick={() => setActiveTab('export')}
          >
            <Download size={14} />
            <span>PDF & JPG</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'text'}
            className={`seg-tab ${activeTab === 'text' ? 'active' : ''}`}
            onClick={() => setActiveTab('text')}
          >
            <FilePenLine size={14} />
            <span>Teks OCR</span>
            {words > 0 && <span className="mini-dot" />}
          </button>
        </div>
      </div>

      {activeTab === 'export' ? (
        <div className="export-studio">
          <div className="doc-settings-grid">
            <label className="field-block">
              <span className="control-label">Nama File</span>
              <input
                type="text"
                className="text-input"
                value={docName}
                onChange={(e) => setDocName(e.target.value)}
                placeholder="dokumen-scan"
              />
            </label>

            <label className="field-block">
              <span className="control-label">Ukuran Halaman PDF</span>
              <select
                className="select-input"
                value={pageSize}
                onChange={(e) => setPageSize(e.target.value as PdfPageSize)}
              >
                <option value="a4">A4 (Standar)</option>
                <option value="letter">Letter</option>
                <option value="fit">Sesuai Proporsi Kertas</option>
              </select>
            </label>
          </div>

          <div className="export-cards">
            <div className="export-card">
              <div className="export-card-head">
                <div className="export-icon icon-sky">
                  <FileImage size={20} />
                </div>
                <div className="export-copy">
                  <h3>Gambar JPG Jernih</h3>
                  <p>
                    Hasil auto-crop kertas lurus, bebas bayangan, plus teks/TTD yang Anda tambahkan.
                  </p>
                </div>
              </div>
              <button
                type="button"
                className="btn btn-secondary export-btn"
                disabled={!activePage || exportingType !== null}
                onClick={() => void handleDownloadJpg()}
              >
                <Download size={15} />
                <span>{exportingType === 'jpg' ? 'Menyiapkan JPG...' : 'Unduh JPG Jernih'}</span>
              </button>
            </div>

            <div className="export-card export-card-featured">
              <div className="export-card-head">
                <div className="export-icon icon-indigo">
                  <FileCheck2 size={20} />
                </div>
                <div className="export-copy">
                  <div className="card-title-row">
                    <h3>PDF Scan + Edit Visual</h3>
                    <span className="rec-tag">Rekomendasi</span>
                  </div>
                  <p>
                    Gabung {Math.max(1, pages.length)} halaman scan jernih ke PDF. Semua teks,
                    whiteout, stabilo & tanda tangan tersimpan sebagai elemen PDF asli + lapisan OCR
                    bisa dicari.
                  </p>
                </div>
              </div>

              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={embedOcrLayer}
                  onChange={(e) => setEmbedOcrLayer(e.target.checked)}
                />
                <span>Sematkan lapisan teks OCR agar PDF bisa diblok & dicari (Ctrl+F)</span>
              </label>

              <button
                type="button"
                className="btn btn-primary export-btn"
                disabled={pages.length === 0 || exportingType !== null}
                onClick={() => void handleDownloadHybridPdf()}
              >
                <Download size={15} />
                <span>
                  {exportingType === 'hybrid-pdf'
                    ? 'Membuat PDF...'
                    : `Unduh PDF Scan (${Math.max(1, pages.length)} Hal)`}
                </span>
              </button>
            </div>

            <div className="export-card">
              <div className="export-card-head">
                <div className="export-icon icon-emerald">
                  <FilePenLine size={20} />
                </div>
                <div className="export-copy">
                  <h3>PDF Teks Murni (Editable Penuh)</h3>
                  <p>
                    Mengubah teks hasil OCR menjadi dokumen PDF teks vektor bersih — langsung bisa
                    diedit ulang di Word, Google Docs, atau PDF Editor.
                  </p>
                </div>
              </div>

              <div className="inline-pdf-opts">
                <label className="inline-font-pick">
                  <span>Ukuran Huruf:</span>
                  <select
                    value={pdfFontSize}
                    onChange={(e) => setPdfFontSize(Number(e.target.value))}
                  >
                    <option value={10}>10 pt</option>
                    <option value={11}>11 pt (Standar)</option>
                    <option value={12}>12 pt</option>
                    <option value={14}>14 pt</option>
                  </select>
                </label>

                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setActiveTab('text')}
                >
                  Edit Teks Dulu →
                </button>
              </div>

              <button
                type="button"
                className="btn btn-secondary export-btn"
                disabled={exportingType !== null || (!combinedAllText.trim() && !text.trim())}
                onClick={() => void handleDownloadEditableTextPdf()}
              >
                <Download size={15} />
                <span>
                  {exportingType === 'text-pdf'
                    ? 'Menyusun PDF Teks...'
                    : 'Unduh PDF Teks Editable'}
                </span>
              </button>
            </div>
          </div>
        </div>
      ) : (
        <>
          <div className="stats-strip">
            <span className="stat-chip">
              <FileText size={13} />
              {words} kata • {chars} karakter
            </span>
            {confidence !== null && (
              <span className={`stat-chip ${confidenceLevel}`}>
                <ShieldCheck size={13} />
                Akurasi {confidence}%
              </span>
            )}
            {durationMs !== null && durationMs > 0 && (
              <span className="stat-chip">
                <Clock size={13} />
                {(durationMs / 1000).toFixed(1)} dtk
              </span>
            )}
            <div className="stats-actions">
              <button
                type="button"
                className={`btn btn-ghost btn-sm ${monoFont ? 'active-chip' : ''}`}
                onClick={() => setMonoFont((v) => !v)}
                title="Ubah font monospace / normal"
              >
                <Type size={14} />
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={handleCopy}
                disabled={!text.trim()}
              >
                {copied ? <Check size={14} /> : <Copy size={14} />}
                <span>{copied ? 'Tersalin' : 'Salin'}</span>
              </button>
            </div>
          </div>

          <div className="editor-wrap">
            <textarea
              className={`result-textarea ${monoFont ? 'font-mono' : ''}`}
              value={text}
              onChange={(e) => onChangeText(e.target.value)}
              placeholder={
                isScanning
                  ? 'Sedang mengenali karakter pada dokumen...'
                  : 'Belum ada teks OCR.\n\nKlik tombol "Ekstrak Teks (OCR)" di panel kiri untuk mengubah foto dokumen menjadi teks yang bisa diedit, lalu ekspor langsung sebagai PDF Teks Editable, TXT, MD, atau JSON.'
              }
              spellCheck={false}
            />
          </div>

          <div className="result-footer">
            <div className="footer-left">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={onCleanText}
                disabled={!text.trim()}
              >
                <Wand2 size={14} />
                <span>Rapikan</span>
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm danger-hover"
                onClick={onClearText}
                disabled={!text.trim()}
              >
                <Trash2 size={14} />
                <span>Bersihkan</span>
              </button>
            </div>

            <div className="footer-right">
              <button
                type="button"
                className="btn btn-accent btn-sm"
                onClick={() => void handleDownloadEditableTextPdf()}
                disabled={!text.trim() || exportingType !== null}
              >
                <FilePenLine size={14} />
                <span>Simpan PDF</span>
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => handleDownloadPlain('txt')}
                disabled={!text.trim()}
              >
                .TXT
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => handleDownloadPlain('md')}
                disabled={!text.trim()}
              >
                .MD
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => handleDownloadPlain('json')}
                disabled={!text.trim()}
              >
                .JSON
              </button>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
