import { FileText, FolderInput, FolderOpen, ScanText, Send, Trash2 } from 'lucide-react';
import type { ScanHistoryItem } from '../../types/ocr';
import type { DocumentSummary } from '../../utils/documentLibrary';

export interface DocumentTableProps {
  documents: DocumentSummary[];
  /** Texts read before documents were kept, without a document of their own */
  history?: ScanHistoryItem[];
  /** Folder of each document that is in one */
  folderById: Map<string, string>;
  openDocumentId: string | null;
  emptyText: string;
  onOpenDocument: (id: string) => void;
  onSendDocument: (id: string) => void;
  /** Opens the name and folder of a document */
  onFileDocument: (id: string) => void;
  onDeleteDocument: (id: string) => void;
  onSelectHistory: (item: ScanHistoryItem) => void;
  onDeleteHistory: (id: string) => void;
}

function formatChanged(time: number): string {
  const date = new Date(time);
  const isToday = date.toDateString() === new Date().toDateString();
  return isToday
    ? `Hari ini, ${date.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}`
    : date.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
}

export function DocumentTable({
  documents,
  history = [],
  folderById,
  openDocumentId,
  emptyText,
  onOpenDocument,
  onSendDocument,
  onFileDocument,
  onDeleteDocument,
  onSelectHistory,
  onDeleteHistory,
}: DocumentTableProps) {
  if (documents.length === 0 && history.length === 0) {
    return (
      <div className="kw-empty">
        <FolderOpen size={28} />
        <span>{emptyText}</span>
      </div>
    );
  }

  return (
    <table className="kw-table">
      <thead>
        <tr>
          <th scope="col">Nama</th>
          <th scope="col" className="kw-col-folder">Folder</th>
          <th scope="col" className="kw-col-pages">Halaman</th>
          <th scope="col" className="kw-col-text">Teks</th>
          <th scope="col" className="kw-col-date">Diubah</th>
          <th scope="col" className="kw-col-actions">
            <span className="sr-only">Tindakan</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {documents.map((doc) => (
          <tr key={doc.id} onDoubleClick={() => onOpenDocument(doc.id)}>
            <td>
              <button type="button" className="kw-doc-name" onClick={() => onOpenDocument(doc.id)}>
                {doc.thumbnail ? <img src={doc.thumbnail} alt="" /> : <FileText size={20} />}
                <span>{doc.title}</span>
                {doc.id === openDocumentId && <em>Terbuka</em>}
              </button>
            </td>
            <td className="kw-col-folder">{folderById.get(doc.id) ?? ''}</td>
            <td className="kw-col-pages">{doc.pageCount}</td>
            <td className="kw-col-text">{doc.text ? 'Sudah dikenali' : 'Belum'}</td>
            <td className="kw-col-date">{formatChanged(doc.updatedAt)}</td>
            <td className="kw-col-actions">
              <button
                type="button"
                className="kw-icon-btn"
                onClick={() => onFileDocument(doc.id)}
                aria-label={`Ubah nama atau folder ${doc.title}`}
                title="Nama dan folder"
              >
                <FolderInput size={16} />
              </button>
              <button
                type="button"
                className="kw-icon-btn"
                onClick={() => onSendDocument(doc.id)}
                aria-label={`Simpan atau kirim ${doc.title}`}
                title="Simpan atau kirim"
              >
                <Send size={16} />
              </button>
              <button
                type="button"
                className="kw-icon-btn danger"
                onClick={() => onDeleteDocument(doc.id)}
                aria-label={`Hapus ${doc.title}`}
                title="Hapus"
              >
                <Trash2 size={16} />
              </button>
            </td>
          </tr>
        ))}
        {history.map((item) => (
          <tr key={item.id}>
            <td>
              <button type="button" className="kw-doc-name" onClick={() => onSelectHistory(item)}>
                {item.thumbnail ? <img src={item.thumbnail} alt="" /> : <ScanText size={20} />}
                <span>{item.fileName}</span>
              </button>
            </td>
            <td className="kw-col-folder" />
            <td className="kw-col-pages">1</td>
            <td className="kw-col-text">Hanya teks</td>
            <td className="kw-col-date">{formatChanged(item.timestamp)}</td>
            <td className="kw-col-actions">
              <button
                type="button"
                className="kw-icon-btn danger"
                onClick={() => onDeleteHistory(item.id)}
                aria-label={`Hapus ${item.fileName}`}
                title="Hapus"
              >
                <Trash2 size={16} />
              </button>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
