import { useState } from 'react';
import { History, Search, Trash2, X, FileText } from 'lucide-react';
import type { ScanHistoryItem } from '../types/ocr';

interface HistoryDrawerProps {
  isOpen: boolean;
  items: ScanHistoryItem[];
  onClose: () => void;
  onSelect: (item: ScanHistoryItem) => void;
  onDelete: (id: string) => void;
  onClearAll: () => void;
}

export function HistoryDrawer({
  isOpen,
  items,
  onClose,
  onSelect,
  onDelete,
  onClearAll,
}: HistoryDrawerProps) {
  const [query, setQuery] = useState('');

  if (!isOpen) return null;

  const normalized = query.trim().toLowerCase();
  const filtered = normalized
    ? items.filter(
        (item) =>
          item.text.toLowerCase().includes(normalized) ||
          item.fileName.toLowerCase().includes(normalized),
      )
    : items;

  return (
    <div className="modal-backdrop drawer-backdrop" role="dialog" aria-modal="true" aria-label="Riwayat Scan">
      <div className="history-drawer">
        <div className="modal-header">
          <div className="modal-title">
            <History size={18} />
            <span>Riwayat Scan Lokal ({items.length})</span>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Tutup riwayat">
            <X size={18} />
          </button>
        </div>

        <div className="history-search-bar">
          <Search size={15} />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Cari isi teks atau nama file..."
          />
        </div>

        <div className="history-list">
          {filtered.length === 0 ? (
            <div className="history-empty">
              <FileText size={28} />
              <p>
                {items.length === 0
                  ? 'Belum ada riwayat scan tersimpan.'
                  : 'Tidak ada hasil yang cocok dengan pencarian.'}
              </p>
            </div>
          ) : (
            filtered.map((item) => (
              <div key={item.id} className="history-item">
                <button
                  type="button"
                  className="history-item-main"
                  onClick={() => {
                    onSelect(item);
                    onClose();
                  }}
                >
                  {item.thumbnail ? (
                    <img src={item.thumbnail} alt="" className="history-thumb" />
                  ) : (
                    <div className="history-thumb history-thumb-fallback">
                      <FileText size={18} />
                    </div>
                  )}
                  <div className="history-meta">
                    <div className="history-top-row">
                      <strong className="history-name">{item.fileName}</strong>
                      <span className="history-badge">{item.confidence}%</span>
                    </div>
                    <p className="history-snippet">{item.text.slice(0, 110) || '(Teks kosong)'}</p>
                    <span className="history-date">
                      {new Date(item.timestamp).toLocaleString('id-ID', {
                        day: '2-digit',
                        month: 'short',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}{' '}
                      • {item.language.toUpperCase()}
                    </span>
                  </div>
                </button>
                <button
                  type="button"
                  className="icon-btn history-del"
                  onClick={() => onDelete(item.id)}
                  aria-label="Hapus riwayat ini"
                >
                  <Trash2 size={15} />
                </button>
              </div>
            ))
          )}
        </div>

        {items.length > 0 && (
          <div className="history-footer">
            <span className="history-note">Tersimpan di browser Anda (maks. 20 riwayat)</span>
            <button type="button" className="btn btn-ghost btn-sm danger-hover" onClick={onClearAll}>
              <Trash2 size={14} />
              <span>Hapus Semua</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
