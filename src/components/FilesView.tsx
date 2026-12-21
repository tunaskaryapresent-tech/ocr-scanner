import { useState } from 'react';
import {
  FileText,
  Image as ImageIcon,
  Plus,
  Search,
  Trash2,
  FolderOpen,
  X,
  ScanText,
} from 'lucide-react';
import type { ScanHistoryItem, ScannedPage } from '../types/ocr';

interface FilesViewProps {
  docTitle: string;
  pages: ScannedPage[];
  history: ScanHistoryItem[];
  onResumeDocument: () => void;
  onClearDocument: () => void;
  onSelectHistory: (item: ScanHistoryItem) => void;
  onDeleteHistory: (id: string) => void;
  onOpenCamera: () => void;
}

type FileFilter = 'all' | 'pdf' | 'image' | 'ocr';

export function FilesView({
  docTitle,
  pages,
  history,
  onResumeDocument,
  onClearDocument,
  onSelectHistory,
  onDeleteHistory,
  onOpenCamera,
}: FilesViewProps) {
  const [filter, setFilter] = useState<FileFilter>('all');
  const [showSearch, setShowSearch] = useState(false);
  const [query, setQuery] = useState('');

  const q = query.trim().toLowerCase();
  const filteredHistory = history.filter((item) => {
    const matchesQuery =
      !q || item.fileName.toLowerCase().includes(q) || item.text.toLowerCase().includes(q);
    if (!matchesQuery) return false;
    if (filter === 'image') return /\.(jpg|jpeg|png|webp)$/i.test(item.fileName);
    if (filter === 'pdf') return /\.pdf$/i.test(item.fileName) || !/\.(jpg|jpeg|png|webp)$/i.test(item.fileName);
    if (filter === 'ocr') return item.text.trim().length > 0;
    return true;
  });

  const activeHasOcr = pages.some((p) => p.ocrText.trim().length > 0);
  const showActiveDoc =
    pages.length > 0 &&
    (!q || docTitle.toLowerCase().includes(q)) &&
    (filter === 'all' || filter === 'pdf' || (filter === 'ocr' && activeHasOcr));

  return (
    <div className="kd-files-view">
      {/* Header matching KlikDo "Dokumen Saya" mockup */}
      <div className="kd-files-header">
        <h2>Dokumen Saya</h2>
        <div className="kd-files-header-actions">
          <button
            type="button"
            className="kd-plain-icon-btn"
            onClick={() => setShowSearch((v) => !v)}
            aria-label="Cari dokumen"
          >
            {showSearch ? <X size={21} /> : <Search size={21} />}
          </button>
        </div>
      </div>

      {showSearch && (
        <div className="kd-search-bar">
          <Search size={16} />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Cari nama file atau teks OCR..."
            autoFocus
          />
        </div>
      )}

      {/* Filter Pills: Semua | PDF | Gambar | OCR */}
      <div className="kd-pill-tabs" role="tablist" aria-label="Filter dokumen">
        {(
          [
            ['all', 'Semua'],
            ['pdf', 'PDF'],
            ['image', 'Gambar'],
            ['ocr', 'OCR'],
          ] as [FileFilter, string][]
        ).map(([val, label]) => (
          <button
            key={val}
            type="button"
            role="tab"
            aria-selected={filter === val}
            className={`kd-pill-tab ${filter === val ? 'active' : ''}`}
            onClick={() => setFilter(val)}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Document List (Clean rows matching KlikDo mockup) */}
      <div className="kd-file-list">
        {showActiveDoc && (
          <div className="kd-file-row kd-file-row-active">
            <button type="button" className="kd-file-row-main" onClick={onResumeDocument}>
              <span className="kd-file-badge badge-pdf-red">
                <FileText size={20} />
              </span>
              <div className="kd-file-meta">
                <strong>{docTitle}.pdf</strong>
                <span>
                  {pages.length} Halaman • Aktif sekarang
                </span>
              </div>
            </button>
            <button
              type="button"
              className="kd-row-del"
              onClick={onClearDocument}
              aria-label="Hapus sesi dokumen aktif"
              title="Hapus"
            >
              <Trash2 size={16} />
            </button>
          </div>
        )}

        {filteredHistory.map((item) => {
          const isImg = /\.(jpg|jpeg|png|webp)$/i.test(item.fileName);
          return (
            <div key={item.id} className="kd-file-row">
              <button
                type="button"
                className="kd-file-row-main"
                onClick={() => onSelectHistory(item)}
              >
                {item.thumbnail ? (
                  <img src={item.thumbnail} alt="" className="kd-file-thumb-img" />
                ) : (
                  <span className={`kd-file-badge ${isImg ? 'badge-img-blue' : 'badge-pdf-red'}`}>
                    {isImg ? <ImageIcon size={20} /> : <ScanText size={20} />}
                  </span>
                )}
                <div className="kd-file-meta">
                  <strong>{item.fileName}</strong>
                  <span>
                    OCR {item.confidence}% •{' '}
                    {new Date(item.timestamp).toLocaleDateString('id-ID', {
                      day: '2-digit',
                      month: 'short',
                      year: 'numeric',
                    })}
                  </span>
                </div>
              </button>
              <button
                type="button"
                className="kd-row-del"
                onClick={() => onDeleteHistory(item.id)}
                aria-label="Hapus file"
                title="Hapus"
              >
                <Trash2 size={16} />
              </button>
            </div>
          );
        })}

        {!showActiveDoc && filteredHistory.length === 0 && (
          <div className="kd-empty-files">
            <FolderOpen size={34} />
            <h3>Belum ada dokumen tersimpan</h3>
            <p>Ketuk tombol + biru di pojok kanan bawah untuk mulai memindai dokumen Anda.</p>
          </div>
        )}
      </div>

      {/* Signature Blue Circular + FAB matching KlikDo "Dokumen Saya" mockup */}
      <button
        type="button"
        className="kd-plus-fab"
        onClick={onOpenCamera}
        aria-label="Scan dokumen baru"
        title="Scan Baru"
      >
        <Plus size={26} />
      </button>
    </div>
  );
}
