import { useRef, useState } from 'react';
import type { DragEvent } from 'react';
import {
  Camera,
  ImagePlus,
  ScanText,
  Sparkles,
  Search,
  FileText,
  Trash2,
  ChevronRight,
  FolderOpen,
} from 'lucide-react';
import type { ScanHistoryItem, ScannedPage } from '../types/ocr';

interface HomeViewProps {
  docTitle: string;
  pages: ScannedPage[];
  history: ScanHistoryItem[];
  onOpenCamera: () => void;
  onAddFiles: (files: FileList | File[], openOcrAfter?: boolean) => void;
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
  onLoadSample,
  onResumeDocument,
  onClearDocument,
  onSelectHistory,
  onDeleteHistory,
}: HomeViewProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const ocrInputRef = useRef<HTMLInputElement | null>(null);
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
      onAddFiles(files, false);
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
          if (e.target.files?.length) onAddFiles(e.target.files, false);
          e.target.value = '';
        }}
      />
      <input
        ref={ocrInputRef}
        type="file"
        accept="image/*"
        className="sr-only"
        onChange={(e) => {
          if (e.target.files?.length) onAddFiles(e.target.files, true);
          e.target.value = '';
        }}
      />

      {/* Search bar ala CamScanner */}
      <div className="cs-search-wrap">
        <Search size={16} />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Cari dokumen atau teks hasil OCR..."
        />
      </div>

      {/* 4 Core CamScanner Quick Shortcuts */}
      <section className="cs-shortcuts" aria-label="Fitur utama">
        <button type="button" className="cs-shortcut-item" onClick={onOpenCamera}>
          <span className="cs-shortcut-icon tone-teal">
            <Camera size={22} />
          </span>
          <span className="cs-shortcut-label">Smart Scan</span>
        </button>

        <button
          type="button"
          className="cs-shortcut-item"
          onClick={() => fileInputRef.current?.click()}
        >
          <span className="cs-shortcut-icon tone-blue">
            <ImagePlus size={22} />
          </span>
          <span className="cs-shortcut-label">Import Foto</span>
        </button>

        <button
          type="button"
          className="cs-shortcut-item"
          onClick={() => ocrInputRef.current?.click()}
        >
          <span className="cs-shortcut-icon tone-violet">
            <ScanText size={22} />
          </span>
          <span className="cs-shortcut-label">Foto ke Teks</span>
        </button>

        <button type="button" className="cs-shortcut-item" onClick={onLoadSample}>
          <span className="cs-shortcut-icon tone-amber">
            <Sparkles size={22} />
          </span>
          <span className="cs-shortcut-label">Coba Demo</span>
        </button>
      </section>

      {/* Active Session Document Card */}
      {pages.length > 0 && (
        <section className="cs-section">
          <div className="cs-section-head">
            <h2>Dokumen Aktif</h2>
            <button type="button" className="cs-link-danger" onClick={onClearDocument}>
              Mulai Baru
            </button>
          </div>

          <div className="cs-doc-card cs-doc-active" onClick={onResumeDocument} role="button" tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && onResumeDocument()}>
            <div className="cs-doc-thumb">
              {pages[0].thumbnailUrl ? (
                <img src={pages[0].thumbnailUrl} alt={docTitle} />
              ) : (
                <FileText size={22} />
              )}
              <span className="cs-page-pill">{pages.length} Hal</span>
            </div>

            <div className="cs-doc-info">
              <strong className="cs-doc-title">{docTitle}</strong>
              <span className="cs-doc-meta">
                Siap diedit, OCR, atau simpan ke PDF & JPG
              </span>
              <div className="cs-doc-tags">
                <span className="cs-mini-tag">Magic Color</span>
                {pages.some((p) => p.annotations.length > 0) && (
                  <span className="cs-mini-tag">Ada Editan PDF</span>
                )}
              </div>
            </div>

            <ChevronRight size={18} className="cs-doc-arrow" />
          </div>
        </section>
      )}

      {/* Recent Scans / Documents List */}
      <section className="cs-section">
        <div className="cs-section-head">
          <h2>Dokumen Terbaru</h2>
          <span className="cs-section-count">{filteredHistory.length} item</span>
        </div>

        {filteredHistory.length === 0 ? (
          <div className="cs-empty-card">
            <div className="cs-empty-icon">
              <FolderOpen size={28} />
            </div>
            <h3>{history.length === 0 ? 'Belum ada dokumen' : 'Tidak ditemukan'}</h3>
            <p>
              {history.length === 0
                ? 'Ketuk tombol kamera di bawah untuk memindai kertas (auto-crop + jernih), atau seret gambar / tekan Ctrl+V.'
                : 'Coba kata kunci pencarian lain.'}
            </p>
            {history.length === 0 && (
              <div className="cs-empty-actions">
                <button type="button" className="cs-btn cs-btn-primary" onClick={onOpenCamera}>
                  <Camera size={16} />
                  <span>Mulai Scan</span>
                </button>
                <button type="button" className="cs-btn cs-btn-ghost" onClick={onLoadSample}>
                  <Sparkles size={15} />
                  <span>Coba Contoh Kertas</span>
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="cs-doc-list">
            {filteredHistory.map((item) => (
              <div key={item.id} className="cs-doc-card">
                <button
                  type="button"
                  className="cs-doc-main-btn"
                  onClick={() => onSelectHistory(item)}
                >
                  <div className="cs-doc-thumb">
                    {item.thumbnail ? (
                      <img src={item.thumbnail} alt="" />
                    ) : (
                      <FileText size={20} />
                    )}
                  </div>
                  <div className="cs-doc-info">
                    <strong className="cs-doc-title">{item.fileName}</strong>
                    <span className="cs-doc-meta">
                      {new Date(item.timestamp).toLocaleString('id-ID', {
                        day: '2-digit',
                        month: 'short',
                        year: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}{' '}
                      • OCR {item.confidence}%
                    </span>
                    <p className="cs-doc-snippet">{item.text.slice(0, 90)}</p>
                  </div>
                </button>

                <button
                  type="button"
                  className="cs-icon-btn cs-del-btn"
                  onClick={() => onDeleteHistory(item.id)}
                  aria-label="Hapus riwayat"
                >
                  <Trash2 size={15} />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {isDragging && (
        <div className="cs-drop-overlay" aria-hidden="true">
          <ImagePlus size={36} />
          <span>Lepas gambar untuk langsung Auto-Crop & Jernihkan</span>
        </div>
      )}

      {/* Signature CamScanner Floating Camera FAB */}
      <button
        type="button"
        className="cs-fab"
        onClick={onOpenCamera}
        aria-label="Buka Kamera Scanner"
        title="Scan Dokumen dengan Kamera"
      >
        <Camera size={24} />
      </button>
    </div>
  );
}
