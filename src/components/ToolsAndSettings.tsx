import {
  CheckCircle2,
  ChevronRight,
  CreditCard,
  Crown,
  FilePlus2,
  FileSpreadsheet,
  KeyRound,
  Layers,
  Minimize2,
  Moon,
  Shield,
  Sparkles,
  Sun,
  Trash2,
  Wifi,
  WifiOff,
} from 'lucide-react';
import {
  FILTER_OPTIONS,
  LANGUAGE_OPTIONS,
  type FilterMode,
  type OcrLanguage,
} from '../types/ocr';
import {
  FREE_MONTHLY_LIMIT,
  formatIndonesianDate,
  type LicenseStatus,
  type MonthlyUsage,
} from '../utils/licenseManager';
import type { SmartPdfToolType } from './SmartPdfToolsModal';

interface ToolsViewProps {
  license: LicenseStatus;
  usage: MonthlyUsage;
  onOpenUpgradeModal: (tab?: 'plans' | 'activate', reason?: string) => void;
  onOpenPdfConverter: () => void;
  onOpenSmartTool: (tool: SmartPdfToolType) => void;
  onOpenBatchCamera: () => void;
  onLoadSample: () => void;
}

/**
 * Tab 3 — KlikDo Pintar & Pro: Free vs Pro PDF toolkit + PDF->Word/Excel converter.
 */
export function ToolsView({
  license,
  usage,
  onOpenUpgradeModal,
  onOpenPdfConverter,
  onOpenSmartTool,
  onOpenBatchCamera,
  onLoadSample,
}: ToolsViewProps) {
  const isPro = license.isPro;

  return (
    <div className="kd-pro-view">
      <div className="kd-pro-hero">
        <div className="kd-pro-crown">
          <Crown size={30} />
        </div>
        <h2>{isPro ? 'KlikDo Pro Aktif' : 'KlikDo Pro'}</h2>
        <p>
          {isPro
            ? license.plan === 'lifetime'
              ? 'Lisensi Selamanya aktif — semua alat PDF, OCR Kop Surat & Mode Offline terbuka!'
              : `Aktif s/d ${license.expiresAt ? formatIndonesianDate(license.expiresAt) : '-'} — bebas batas, HD & bisa offline!`
            : `Gratis ${FREE_MONTHLY_LIMIT} dok/bln (${usage.count}/${FREE_MONTHLY_LIMIT} terpakai). Upgrade Pro mulai Rp 5.000/bln atau Rp 100.000 selamanya!`}
        </p>

        <ul className="kd-pro-perks">
          <li>
            <CheckCircle2 size={17} />
            <span>Tanpa batas 20 dok/bln — PDF HD jernih & bebas watermark selamanya</span>
          </li>
          <li>
            <CheckCircle2 size={17} />
            <span>PDF → Word/Excel, OCR Kop Surat, Kompres, KTP A4 & 100% Offline</span>
          </li>
        </ul>

        {isPro ? (
          <button type="button" className="kd-gold-cta" onClick={onOpenPdfConverter}>
            <FileSpreadsheet size={18} />
            <span>Konversi PDF → Word & Excel</span>
            <ChevronRight size={18} />
          </button>
        ) : (
          <button
            type="button"
            className="kd-gold-cta"
            onClick={() => onOpenUpgradeModal('plans')}
          >
            <Crown size={18} />
            <span>Upgrade Pro • Rp 5.000/bln</span>
            <ChevronRight size={18} />
          </button>
        )}

        <div className="kd-pro-sub-btns">
          {!isPro ? (
            <>
              <button
                type="button"
                className="kd-pro-glass-btn"
                onClick={() => onOpenUpgradeModal('activate')}
              >
                <KeyRound size={15} />
                <span>Masukkan Kode Pro</span>
              </button>
              <button type="button" className="kd-pro-glass-btn" onClick={onOpenPdfConverter}>
                <FileSpreadsheet size={15} />
                <span>PDF → Word/Excel</span>
              </button>
            </>
          ) : (
            <>
              <button type="button" className="kd-pro-glass-btn" onClick={onOpenBatchCamera}>
                <Layers size={15} />
                <span>Banyak Halaman</span>
              </button>
              <button type="button" className="kd-pro-glass-btn" onClick={onLoadSample}>
                <Sparkles size={15} />
                <span>Demo Surat</span>
              </button>
            </>
          )}
        </div>
      </div>

      <section className="kd-smart-grid" aria-label="Alat PDF Pintar">
        <button type="button" className="kd-feature-card" onClick={() => onOpenSmartTool('merge')}>
          <span className="kd-f-icon icon-blue">
            <FilePlus2 size={20} />
          </span>
          <div className="kd-f-text">
            <strong>
              Gabung PDF <em className="kd-free-pill">GRATIS</em>
            </strong>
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
            <strong>
              Kompres PDF {!isPro && <em className="kd-pro-pill">PRO</em>}
            </strong>
            <span>Perkecil ukuran</span>
          </div>
        </button>

        <button type="button" className="kd-feature-card" onClick={() => onOpenSmartTool('ktp')}>
          <span className="kd-f-icon icon-mint">
            <CreditCard size={20} />
          </span>
          <div className="kd-f-text">
            <strong>
              KTP 2 Sisi A4 {!isPro && <em className="kd-pro-pill">PRO</em>}
            </strong>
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
            <strong>
              Watermark PDF {!isPro && <em className="kd-pro-pill">PRO</em>}
            </strong>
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
  license: LicenseStatus;
  usage: MonthlyUsage;
  deviceId: string;
  isOnline: boolean;
  onOpenUpgradeModal: (tab?: 'plans' | 'activate') => void;
  onClearLicense: () => void;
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
  license,
  usage,
  deviceId,
  isOnline,
  onOpenUpgradeModal,
  onClearLicense,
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

      {/* License & Quota Card */}
      <div className={`kd-license-card ${license.isPro ? 'is-pro' : ''}`}>
        <div className="kd-license-top">
          <div className="kd-license-title">
            <span className="kd-pro-crown-mini">
              <Crown size={18} />
            </span>
            <div>
              <strong>
                {license.isPro
                  ? license.plan === 'lifetime'
                    ? 'KlikDo Pro Selamanya'
                    : 'KlikDo Pro Bulanan'
                  : 'KlikDo Gratis'}
              </strong>
              <span>
                {license.isPro
                  ? license.plan === 'lifetime'
                    ? 'Semua fitur & Mode Offline aktif permanen'
                    : `Aktif s/d ${license.expiresAt ? formatIndonesianDate(license.expiresAt) : '-'}`
                  : `Kuota bulan ini: ${usage.count} / ${usage.limit} dokumen HD tanpa watermark`}
              </span>
            </div>
          </div>

          <span className={`kd-net-badge ${isOnline ? 'online' : 'offline'}`}>
            {isOnline ? <Wifi size={12} /> : <WifiOff size={12} />}
            <span>{isOnline ? 'Online' : 'Offline'}</span>
          </span>
        </div>

        <div className="kd-license-meta">
          <span>
            ID Perangkat: <strong>{deviceId}</strong>
          </span>
          <span>
            Mode Offline: <strong>{license.isPro ? 'Aktif (Pro)' : 'Khusus Pro'}</strong>
          </span>
        </div>

        <div className="kd-license-actions">
          <button
            type="button"
            className="kd-btn kd-btn-primary cs-btn-sm"
            onClick={() => onOpenUpgradeModal('plans')}
          >
            <Crown size={14} />
            <span>{license.isPro ? 'Detail / Perpanjang' : 'Upgrade Pro (Rp 5rb)'}</span>
          </button>
          <button
            type="button"
            className="cs-btn cs-btn-secondary cs-btn-sm"
            onClick={() => onOpenUpgradeModal('activate')}
          >
            <KeyRound size={14} />
            <span>{license.isPro ? 'Ganti Kode' : 'Masukkan Kode'}</span>
          </button>
          {license.isPro && (
            <button
              type="button"
              className="cs-btn cs-btn-ghost cs-btn-sm"
              onClick={onClearLicense}
            >
              Nonaktifkan
            </button>
          )}
        </div>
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
