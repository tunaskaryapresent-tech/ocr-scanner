import { useState } from 'react';
import {
  Camera,
  FileText,
  Image as ImageIcon,
  Plus,
  Search,
  Trash2,
  FolderInput,
  FolderOpen,
  X,
  ScanText,
} from 'lucide-react';
import type { ScanHistoryItem, ScannedPage } from '../types/ocr';
import type { DocumentSummary } from '../utils/documentLibrary';
import { FolderChips } from './FolderChips';
import { WhatsAppIcon } from './WhatsAppSendButton';

interface FilesViewProps {
  docTitle: string;
  pages: ScannedPage[];
  documents: DocumentSummary[];
  activeDocumentId: string | null;
  /** Folder of each document that is in one */
  folderById: Map<string, string>;
  history: ScanHistoryItem[];
  onResumeDocument: () => void;
  onClearDocument: () => void;
  onOpenDocument: (id: string) => void;
  onDeleteDocument: (id: string) => void;
  /** Opens the send options of a document; without an id, of the open one */
  onSendDocument: (id?: string) => void;
  /** Opens the name and folder of a document */
  onFileDocument: (id: string) => void;
  onSelectHistory: (item: ScanHistoryItem) => void;
  onDeleteHistory: (id: string) => void;
  onOpenCamera: () => void;
}

type FileFilter = 'all' | 'pdf' | 'image' | 'ocr';

export function FilesView({
  docTitle,
  pages,
  documents,
  activeDocumentId,
  folderById,
  history,
  onResumeDocument,
  onClearDocument,
  onOpenDocument,
  onDeleteDocument,
  onSendDocument,
  onFileDocument,
  onSelectHistory,
  onDeleteHistory,
  onOpenCamera,
}: FilesViewProps) {
  const [filter, setFilter] = useState<FileFilter>('all');
  const [showSearch, setShowSearch] = useState(false);
  const [query, setQuery] = useState('');
  const [chosenFolder, setFolder] = useState<string | null>(null);
  // The last document may have left the folder
  const folder = [...folderById.values()].includes(chosenFolder ?? '') ? chosenFolder : null;

  const q = query.trim().toLowerCase();
  const documentIds = new Set(documents.map((doc) => doc.id));
  const filteredDocuments = documents.filter((doc) => {
    if (doc.id === activeDocumentId && pages.length > 0) return false;
    if (folder && folderById.get(doc.id) !== folder) return false;
    if (q && !doc.title.toLowerCase().includes(q) && !doc.text.toLowerCase().includes(q)) {
      return false;
    }
    // Every scan can be saved as PDF or JPG, so it belongs to both tabs
    if (filter === 'ocr') return doc.text.length > 0;
    return true;
  });
  const filteredHistory = history.filter((item) => {
    if (folder) return false;
    // The saved document already holds this OCR text
    if (item.documentId && documentIds.has(item.documentId)) return false;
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
    (!folder || folderById.get(activeDocumentId ?? '') === folder) &&
    (!q ||
      docTitle.toLowerCase().includes(q) ||
      pages.some((p) => p.ocrText.toLowerCase().includes(q))) &&
    (filter !== 'ocr' || activeHasOcr);
  const isLibraryEmpty = pages.length === 0 && documents.length === 0 && history.length === 0;

  return (
    <div className="kd-files-view">
      {/* Header matching KlikDo "Dokumen Saya" mockup */}
      <div className="kd-files-header">
        <h2>Dokumen Saya</h2>
        <div className="kd-files-header-actions">
          <button
            type="button"
            className="kd-plain-icon-btn"
            onClick={() => {
              // Closing the search also clears it, so no hidden filter stays active
              setQuery('');
              setShowSearch((v) => !v);
            }}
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

      <FolderChips folderById={folderById} selected={folder} onSelect={setFolder} />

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
            {activeDocumentId && documentIds.has(activeDocumentId) && (
              <button
                type="button"
                className="kd-row-del kd-row-file"
                onClick={() => onFileDocument(activeDocumentId)}
                aria-label={`Ubah nama atau folder ${docTitle}`}
                title="Nama dan folder"
              >
                <FolderInput size={17} />
              </button>
            )}
            <button
              type="button"
              className="kd-row-del kd-row-send"
              onClick={() => onSendDocument()}
              aria-label={`Kirim ${docTitle} ke WhatsApp`}
              title="Kirim ke WhatsApp"
            >
              <WhatsAppIcon />
            </button>
            <button
              type="button"
              className="kd-row-del"
              onClick={onClearDocument}
              aria-label="Hapus dokumen aktif"
              title="Hapus"
            >
              <Trash2 size={16} />
            </button>
          </div>
        )}

        {filteredDocuments.map((doc) => (
          <div key={doc.id} className="kd-file-row">
            <button
              type="button"
              className="kd-file-row-main"
              onClick={() => onOpenDocument(doc.id)}
            >
              {doc.thumbnail ? (
                <img src={doc.thumbnail} alt="" className="kd-file-thumb-img" />
              ) : (
                <span className="kd-file-badge badge-pdf-red">
                  <FileText size={20} />
                </span>
              )}
              <div className="kd-file-meta">
                <strong>{doc.title}.pdf</strong>
                <span>
                  {doc.pageCount} Halaman •{' '}
                  {new Date(doc.updatedAt).toLocaleDateString('id-ID', {
                    day: '2-digit',
                    month: 'short',
                    year: 'numeric',
                  })}
                </span>
              </div>
            </button>
            <button
              type="button"
              className="kd-row-del kd-row-file"
              onClick={() => onFileDocument(doc.id)}
              aria-label={`Ubah nama atau folder ${doc.title}`}
              title="Nama dan folder"
            >
              <FolderInput size={17} />
            </button>
            <button
              type="button"
              className="kd-row-del kd-row-send"
              onClick={() => onSendDocument(doc.id)}
              aria-label={`Kirim ${doc.title} ke WhatsApp`}
              title="Kirim ke WhatsApp"
            >
              <WhatsAppIcon />
            </button>
            <button
              type="button"
              className="kd-row-del"
              onClick={() => onDeleteDocument(doc.id)}
              aria-label={`Hapus dokumen ${doc.title}`}
              title="Hapus"
            >
              <Trash2 size={16} />
            </button>
          </div>
        ))}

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

        {!showActiveDoc && filteredDocuments.length === 0 && filteredHistory.length === 0 && (
          <div className="kd-empty-files">
            <FolderOpen size={34} />
            <h3>{isLibraryEmpty ? 'Belum ada dokumen tersimpan' : 'Tidak ada dokumen yang cocok'}</h3>
            <p>
              {isLibraryEmpty
                ? 'Foto kertasnya, KlikDo merapikan dan menyimpannya di sini.'
                : 'Coba kata kunci lain atau buka tab Semua.'}
            </p>
            {isLibraryEmpty && (
              <button type="button" className="kd-btn kd-btn-primary" onClick={onOpenCamera}>
                <Camera size={18} />
                <span>Scan sekarang</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Signature Blue Circular + FAB matching KlikDo "Dokumen Saya" mockup */}
      {!isLibraryEmpty && (
        <button
          type="button"
          className="kd-plus-fab"
          onClick={onOpenCamera}
          aria-label="Scan dokumen baru"
          title="Scan Baru"
        >
          <Plus size={26} />
        </button>
      )}
    </div>
  );
}
