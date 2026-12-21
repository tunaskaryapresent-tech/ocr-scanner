import { useRef, useState } from 'react';
import type { DragEvent } from 'react';
import {
  Camera,
  ImagePlus,
  Layers,
  FileSpreadsheet,
  Sparkles,
  Search,
  FileText,
  Trash2,
  ArrowRight,
  FolderOpen,
  ShieldCheck,
  Clock,
} from 'lucide-react';
import type { ScanHistoryItem, ScannedPage } from '../types/ocr';

interface HomeViewProps {
  docTitle: string;
  pages: ScannedPage[];
  history: ScanHistoryItem[];
  onOpenCamera: (batchMode: boolean) => void;
  onAddFiles: (files: FileList | File[]) => void;
  onOpenPdfConverter: () => void;
  onLoadSample: () => void;
  onResumeDocument: () => void;
  onClearDocument: () => void;
  onSelectHistory: (item: ScanHistoryItem) => void;
  onDeleteHistory: (id: string) => void;
}

export function HomeView({
  docTitle,
  pages,
  history,
  onOpenCamera,
  onAddFiles,
  onOpenPdfConverter,
  onLoadSample,
  onResumeDocument,
  onClearDocument,
  onSelectHistory,
  onDeleteHistory,
}: HomeViewProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [query, setQuery] = useState('');
  const [isDragging, setIsDragging] = useState(false);

  const normalized = query.trim().toLowerCase();
  const filteredHistory = normalized
    ? history.filter(
        (h) =>
          h.fileName.toLowerCase().includes(normalized) ||
          h.text.toLowerCase().includes(normalized),
      )
    : history;

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const files = Array.from(e.dataTransfer.files || []).filter((f) =>
      f.type.startsWith('image/'),
    );
    if (files.length > 0) {
      onAddFiles(files);
    }
  };

  return (
    <div
      className={`cs-home ${isDragging ? 'cs-home-dragging' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={handleDrop}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        className="sr-only"
        onChange={(e) => {
          if (e.target.files?.length) onAddFiles(e.target.files);
          e.target.value = '';
        }}
      />

      {/* Top Search & Quick Status Row */}
      <div className="cs-home-top">
        <div className="cs-search-wrap">
          <Search size={16} />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Cari dokumen, catatan, atau teks hasil OCR..."
          />
        </div>
        <span className="cs-local-badge" title="Semua file diproses lokal di browser tanpa server">
          <ShieldCheck size={14} />
          <span>100% Privat di Browser</span>
        </span>
      </div>

      {/* Signature CamScanner Pro Hero Banner */}
      <section className="cs-hero-banner">
        <div className="cs-hero-copy">
          <span className="cs-hero-eyebrow">
            <Sparkles size={12} />
            <span>Auto-Crop Kertas • Magic Color • PDF / Word / Excel</span>
          </span>
          <h2>Pindai dokumen kertas jadi jernih, lurus & siap edit.</h2>
          <p>
            Foto 1 atau banyak halaman sekaligus, rapikan tepi kertas otomatis, edit teks & tanda
            tangan, lalu simpan ke PDF, JPG, Word, atau Excel.
          </p>

          <div className="cs-hero-actions">
            <button
              type="button"
              className="cs-btn cs-btn-hero-primary"
              onClick={() => onOpenCamera(false)}
            >
              <Camera size={17} />
              <span>Scan Kamera</span>
            </button>
            <button
              type="button"
              className="cs-btn cs-btn-hero-glass"
              onClick={() => onOpenCamera(true)}
            >
              <Layers size={16} />
              <span>Banyak Halaman</span>
            </button>
            <button
              type="button"
              className="cs-btn cs-btn-hero-ghost"
              onClick={onLoadSample}
            >
              <Sparkles size={15} />
              <span>Coba Demo</span>
            </button>
          </div>
        </div>

        {/* Stylized Live Scan Graphic (Desktop & Tablet) */}
        <div className="cs-hero-visual" aria-hidden="true">
          <div className="cs-mock-paper">
            <div className="cs-mock-header" />
            <div className="cs-mock-line w-85" />
            <div className="cs-mock-line w-70" />
            <div className="cs-mock-grid">
              <span />
              <span />
              <span />
              <span />
            </div>
            <div className="cs-mock-line w-60" />
            <div className="cs-mock-stamp">JERNIH</div>
            <div className="cs-mock-laser" />
          </div>
        </div>
      </section>

      {/* 4 Core CamScanner Action Tiles */}
      <section className="cs-shortcuts" aria-label="Fitur utama">
        <button type="button" className="cs-shortcut-card" onClick={() => onOpenCamera(false)}>
          <span className="cs-shortcut-icon tone-teal">
            <Camera size={22} />
          </span>
          <div className="cs-shortcut-meta">
            <strong>Smart Scan</strong>
            <span>Auto-crop 4 sudut</span>
          </div>
        </button>

        <button type="button" className="cs-shortcut-card" onClick={() => onOpenCamera(true)}>
          <span className="cs-shortcut-icon tone-amber">
            <Layers size={22} />
          </span>
          <div className="cs-shortcut-meta">
            <strong>Banyak Hal</strong>
            <span>Jepret beruntun</span>
          </div>
        </button>

        <button
          type="button"
          className="cs-shortcut-card"
          onClick={() => fileInputRef.current?.click()}
        >
          <span className="cs-shortcut-icon tone-blue">
            <ImagePlus size={22} />
          </span>
          <div className="cs-shortcut-meta">
            <strong>Import Foto</strong>
            <span>Galeri / Ctrl+V</span>
          </div>
        </button>

        <button type="button" className="cs-shortcut-card" onClick={onOpenPdfConverter}>
          <span className="cs-shortcut-icon tone-violet">
            <FileSpreadsheet size={22} />
          </span>
          <div className="cs-shortcut-meta">
            <strong>PDF → Word/XLS</strong>
            <span>Konversi instan</span>
          </div>
        </button>
      </section>

      {/* Active Session Document Banner */}
      {pages.length > 0 && (
        <section className="cs-section">
          <div className="cs-section-head">
            <h3>Sedang Dikerjakan</h3>
            <button type="button" className="cs-link-danger" onClick={onClearDocument}>
              Mulai Dokumen Baru
            </button>
          </div>

          <div
            className="cs-active-doc-banner"
            onClick={onResumeDocument}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => e.key === 'Enter' && onResumeDocument()}
          >
            <div className="cs-active-thumb">
              {pages[0].thumbnailUrl ? (
                <img src={pages[0].thumbnailUrl} alt={docTitle} />
              ) : (
                <FileText size={22} />
              )}
              <span className="cs-page-pill">{pages.length} Hal</span>
            </div>

            <div className="cs-active-info">
              <strong>{docTitle}</strong>
              <span>
                Lanjutkan filter Magic Color, edit teks/TTD PDF, OCR, atau simpan ke PDF/JPG/Word/Excel
              </span>
              <div className="cs-doc-tags">
                <span className="cs-mini-tag">{pages.length} Halaman</span>
                <span className="cs-mini-tag">Magic Color</span>
                {pages.some((p) => p.annotations.length > 0) && (
                  <span className="cs-mini-tag">Ada Editan PDF</span>
                )}
              </div>
            </div>

            <span className="cs-resume-pill">
              <span>Buka Studio</span>
              <ArrowRight size={15} />
            </span>
          </div>
        </section>
      )}

      {/* Visual Document Gallery Grid */}
      <section className="cs-section">
        <div className="cs-section-head">
          <h3>Dokumen Terbaru</h3>
          <span className="cs-section-count">{filteredHistory.length} dokumen tersimpan</span>
        </div>

        {filteredHistory.length === 0 ? (
          <div className="cs-empty-card">
            <div className="cs-empty-icon">
              <FolderOpen size={28} />
            </div>
            <h4>{history.length === 0 ? 'Ruang dokumen Anda masih kosong' : 'Dokumen tidak ditemukan'}</h4>
            <p>
              {history.length === 0
                ? 'Mulai dengan memotret kertas, mengimpor foto dari galeri, atau seret gambar langsung ke halaman ini.'
                : 'Coba cari dengan kata kunci lain.'}
            </p>
            {history.length === 0 && (
              <div className="cs-empty-actions">
                <button
                  type="button"
                  className="cs-btn cs-btn-primary"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <ImagePlus size={16} />
                  <span>Pilih Foto Dokumen</span>
                </button>
                <button type="button" className="cs-btn cs-btn-secondary" onClick={onLoadSample}>
                  <Sparkles size={15} />
                  <span>Coba Contoh Nota Miring</span>
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="cs-doc-grid">
            {filteredHistory.map((item) => (
              <article key={item.id} className="cs-grid-card">
                <button
                  type="button"
                  className="cs-grid-card-preview"
                  onClick={() => onSelectHistory(item)}
                >
                  {item.thumbnail ? (
                    <img src={item.thumbnail} alt={item.fileName} />
                  ) : (
                    <div className="cs-grid-card-placeholder">
                      <FileText size={28} />
                    </div>
                  )}
                  <span className="cs-grid-badge">OCR {item.confidence}%</span>
                </button>

                <div className="cs-grid-card-body">
                  <button
                    type="button"
                    className="cs-grid-title-btn"
                    onClick={() => onSelectHistory(item)}
                  >
                    <strong>{item.fileName}</strong>
                    <p>{item.text.slice(0, 72) || '(Teks kosong)'}</p>
                  </button>

                  <div className="cs-grid-card-foot">
                    <span className="cs-grid-date">
                      <Clock size={12} />
                      {new Date(item.timestamp).toLocaleDateString('id-ID', {
                        day: '2-digit',
                        month: 'short',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                    <button
                      type="button"
                      className="cs-icon-btn cs-icon-sm cs-del-btn"
                      onClick={() => onDeleteHistory(item.id)}
                      aria-label="Hapus dokumen"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      {isDragging && (
        <div className="cs-drop-overlay" aria-hidden="true">
          <ImagePlus size={40} />
          <span>Lepas gambar untuk langsung Auto-Crop & Jernihkan</span>
        </div>
      )}

      {/* Mobile Signature Floating Camera FAB */}
      <button
        type="button"
        className="cs-fab"
        onClick={() => onOpenCamera(false)}
        aria-label="Buka Kamera Scanner"
        title="Scan Dokumen dengan Kamera"
      >
        <Camera size={24} />
      </button>
    </div>
  );
}
