import {
  CheckCircle2,
  ChevronRight,
  Crown,
  FileSpreadsheet,
  Layers,
  Moon,
  Sparkles,
  Sun,
  Trash2,
} from 'lucide-react';
import {
  FILTER_OPTIONS,
  LANGUAGE_OPTIONS,
  type FilterMode,
  type OcrLanguage,
} from '../types/ocr';

interface ToolsViewProps {
  onOpenPdfConverter: () => void;
  onOpenBatchCamera: () => void;
  onLoadSample: () => void;
}

/**
 * Tab 3 — Styled after KlikDo's vibrant blue-violet "KlikDo Pro" showcase screen,
 * wired to 100% real working features (PDF->Word/Excel, Multi-Page Scan, Demo).
 */
export function ToolsView({
  onOpenPdfConverter,
  onOpenBatchCamera,
  onLoadSample,
}: ToolsViewProps) {
  return (
    <div className="kd-pro-view">
      <div className="kd-pro-hero">
        <div className="kd-pro-crown">
          <Crown size={34} />
        </div>
        <h2>KlikDo Pintar</h2>
        <p>Semua fitur profesional gratis langsung di browser, tanpa watermark & 100% privat!</p>

        <ul className="kd-pro-perks">
          <li>
            <CheckCircle2 size={18} />
            <span>Auto-Crop otomatis kertas, e-KTP & kartu ID</span>
          </li>
          <li>
            <CheckCircle2 size={18} />
            <span>Filter Putih Bersih, Tanpa Filter & Edit PDF / TTD</span>
          </li>
          <li>
            <CheckCircle2 size={18} />
            <span>Ekspor PDF, JPG, Word (.docx) & Excel (.xlsx)</span>
          </li>
        </ul>

        <button type="button" className="kd-gold-cta" onClick={onOpenPdfConverter}>
          <FileSpreadsheet size={18} />
          <span>Konversi PDF → Word & Excel</span>
          <ChevronRight size={18} />
        </button>

        <div className="kd-pro-sub-btns">
          <button type="button" className="kd-pro-glass-btn" onClick={onOpenBatchCamera}>
            <Layers size={16} />
            <span>Foto Banyak Halaman</span>
          </button>
          <button type="button" className="kd-pro-glass-btn" onClick={onLoadSample}>
            <Sparkles size={16} />
            <span>Coba Demo Scan</span>
          </button>
        </div>
      </div>
    </div>
  );
}

interface SettingsViewProps {
  theme: 'light' | 'dark';
  defaultFilter: FilterMode;
  defaultLanguage: OcrLanguage;
  historyCount: number;
  onToggleTheme: () => void;
  onDefaultFilterChange: (f: FilterMode) => void;
  onDefaultLanguageChange: (l: OcrLanguage) => void;
  onClearHistory: () => void;
}

export function SettingsView({
  theme,
  defaultFilter,
  defaultLanguage,
  historyCount,
  onToggleTheme,
  onDefaultFilterChange,
  onDefaultLanguageChange,
  onClearHistory,
}: SettingsViewProps) {
  return (
    <div className="kd-settings-view">
      <div className="kd-files-header">
        <h2>Pengaturan</h2>
      </div>

      <div className="kd-settings-card">
        <div className="kd-setting-row">
          <div>
            <strong>Tampilan Aplikasi</strong>
            <span>Pilih tema terang biru bersih atau mode gelap</span>
          </div>
          <button type="button" className="kd-setting-pill" onClick={onToggleTheme}>
            {theme === 'light' ? <Moon size={15} /> : <Sun size={15} />}
            <span>{theme === 'light' ? 'Gelap' : 'Terang'}</span>
          </button>
        </div>

        <div className="kd-setting-row">
          <div>
            <strong>Filter Bawaan Saat Scan</strong>
            <span>Pilih Putih Bersih atau Tanpa Filter otomatis</span>
          </div>
          <select
            className="kd-setting-select"
            value={defaultFilter}
            onChange={(e) => onDefaultFilterChange(e.target.value as FilterMode)}
          >
            {FILTER_OPTIONS.map((f) => (
              <option key={f.value} value={f.value}>
                {f.label}
              </option>
            ))}
          </select>
        </div>

        <div className="kd-setting-row">
          <div>
            <strong>Bahasa OCR Utama</strong>
            <span>Digunakan saat ekstrak teks & konversi PDF scan</span>
          </div>
          <select
            className="kd-setting-select"
            value={defaultLanguage}
            onChange={(e) => onDefaultLanguageChange(e.target.value as OcrLanguage)}
          >
            {LANGUAGE_OPTIONS.map((l) => (
              <option key={l.value} value={l.value}>
                {l.label}
              </option>
            ))}
          </select>
        </div>

        <div className="kd-setting-row">
          <div>
            <strong>Riwayat Lokal ({historyCount} item)</strong>
            <span>Semua hasil scan hanya tersimpan di browser ini</span>
          </div>
          <button
            type="button"
            className="kd-setting-pill danger"
            disabled={historyCount === 0}
            onClick={onClearHistory}
          >
            <Trash2 size={15} />
            <span>Hapus Semua</span>
          </button>
        </div>
      </div>
    </div>
  );
}
