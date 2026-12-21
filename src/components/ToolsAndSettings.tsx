import {
  CheckCircle2,
  ChevronRight,
  CreditCard,
  Crown,
  FilePlus2,
  FileSpreadsheet,
  Layers,
  Minimize2,
  Moon,
  Shield,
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
import type { SmartPdfToolType } from './SmartPdfToolsModal';

interface ToolsViewProps {
  onOpenPdfConverter: () => void;
  onOpenSmartTool: (tool: SmartPdfToolType) => void;
  onOpenBatchCamera: () => void;
  onLoadSample: () => void;
}

/**
 * Tab 3 — KlikDo Pintar: full offline-capable PDF toolkit + PDF->Word/Excel converter.
 */
export function ToolsView({
  onOpenPdfConverter,
  onOpenSmartTool,
  onOpenBatchCamera,
  onLoadSample,
}: ToolsViewProps) {
  return (
    <div className="kd-pro-view">
      <div className="kd-pro-hero">
        <div className="kd-pro-crown">
          <Crown size={30} />
        </div>
        <h2>KlikDo Pintar</h2>
        <p>Alat PDF & OCR lengkap — gratis, ringan, tanpa watermark & bisa offline!</p>

        <ul className="kd-pro-perks">
          <li>
            <CheckCircle2 size={17} />
            <span>OCR Tata Letak: jaga Kop Surat, garis & tabel ke Word/PDF</span>
          </li>
          <li>
            <CheckCircle2 size={17} />
            <span>Gabung PDF, Kompres ukuran, Watermark & KTP 2 Sisi A4</span>
          </li>
        </ul>

        <button type="button" className="kd-gold-cta" onClick={onOpenPdfConverter}>
          <FileSpreadsheet size={18} />
          <span>Konversi PDF → Word & Excel</span>
          <ChevronRight size={18} />
        </button>

        <div className="kd-pro-sub-btns">
          <button type="button" className="kd-pro-glass-btn" onClick={onOpenBatchCamera}>
            <Layers size={15} />
            <span>Banyak Halaman</span>
          </button>
          <button type="button" className="kd-pro-glass-btn" onClick={onLoadSample}>
            <Sparkles size={15} />
            <span>Demo Surat</span>
          </button>
        </div>
      </div>

      <section className="kd-smart-grid" aria-label="Alat PDF Pintar">
        <button type="button" className="kd-feature-card" onClick={() => onOpenSmartTool('merge')}>
          <span className="kd-f-icon icon-blue">
            <FilePlus2 size={20} />
          </span>
          <div className="kd-f-text">
            <strong>Gabung PDF</strong>
            <span>Satukan banyak PDF</span>
          </div>
        </button>

        <button
          type="button"
          className="kd-feature-card"
          onClick={() => onOpenSmartTool('compress')}
        >
          <span className="kd-f-icon icon-red">
            <Minimize2 size={20} />
          </span>
          <div className="kd-f-text">
            <strong>Kompres PDF</strong>
            <span>Perkecil ukuran</span>
          </div>
        </button>

        <button type="button" className="kd-feature-card" onClick={() => onOpenSmartTool('ktp')}>
          <span className="kd-f-icon icon-mint">
            <CreditCard size={20} />
          </span>
          <div className="kd-f-text">
            <strong>KTP 2 Sisi A4</strong>
            <span>Depan & belakang</span>
          </div>
        </button>

        <button
          type="button"
          className="kd-feature-card"
          onClick={() => onOpenSmartTool('watermark')}
        >
          <span className="kd-f-icon icon-purple">
            <Shield size={20} />
          </span>
          <div className="kd-f-text">
            <strong>Watermark PDF</strong>
            <span>Pelindung dokumen</span>
          </div>
        </button>
      </section>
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
