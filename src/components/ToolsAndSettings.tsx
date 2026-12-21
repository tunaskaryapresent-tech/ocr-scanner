import {
  Bell,
  BellOff,
  ChevronRight,
  Crown,
  FilePlus2,
  FileSpreadsheet,
  Infinity as InfinityIcon,
  KeyRound,
  Layers,
  Minimize2,
  Moon,
  RotateCw,
  Scissors,
  Shield,
  Smartphone,
  Sun,
  Trash2,
  Wifi,
  WifiOff,
  Wrench,
} from 'lucide-react';
import {
  FILTER_OPTIONS,
  LANGUAGE_OPTIONS,
  type FilterMode,
  type OcrLanguage,
} from '../types/ocr';
import type { DeviceInfo } from '../utils/deviceNotifier';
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
}

/**
 * Tab 3 — KlikDo Pro & Alat PDF Lengkap (Clean, Airy, Launch-Ready).
 */
export function ToolsView({
  license,
  usage,
  onOpenUpgradeModal,
  onOpenPdfConverter,
  onOpenSmartTool,
  onOpenBatchCamera,
}: ToolsViewProps) {
  const isPro = license.isPro;

  return (
    <div className="kd-pro-view">
      <div className="kd-pro-hero compact">
        <div className="kd-pro-hero-head">
          <div className="kd-pro-crown sm">
            <Crown size={26} />
          </div>
          <div className="kd-pro-hero-copy">
            <h2>{isPro ? 'KlikDo Pro Aktif' : 'KlikDo Pro'}</h2>
            <p>
              {isPro
                ? license.plan === 'lifetime'
                  ? 'Aktif Selamanya • Semua fitur & Offline terbuka'
                  : `Aktif s/d ${license.expiresAt ? formatIndonesianDate(license.expiresAt) : '-'}`
                : `Kuota gratis ${usage.count}/${FREE_MONTHLY_LIMIT} dok bulan ini`}
            </p>
          </div>
        </div>

        <div className="kd-pro-pill-row">
          <span>
            <InfinityIcon size={13} /> Tanpa Batas
          </span>
          <span>
            <Wrench size={13} /> Alat PDF Pro
          </span>
          <span>
            <WifiOff size={13} /> Mode Offline
          </span>
        </div>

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
            <span>Upgrade • Mulai Rp 5.000/bln</span>
            <ChevronRight size={18} />
          </button>
        )}

        <div className="kd-pro-sub-btns">
          {!isPro ? (
            <button
              type="button"
              className="kd-pro-glass-btn"
              onClick={() => onOpenUpgradeModal('activate')}
            >
              <KeyRound size={15} />
              <span>Sudah Punya Kode? Aktivasi</span>
            </button>
          ) : (
            <button type="button" className="kd-pro-glass-btn" onClick={onOpenBatchCamera}>
              <Layers size={15} />
              <span>Scan Banyak Halaman</span>
            </button>
          )}
        </div>
      </div>

      <div className="kd-section-heading">
        <h3>Alat PDF Lengkap</h3>
        <span>{isPro ? 'Semua terbuka' : 'Gabung PDF gratis'}</span>
      </div>

      <section className="kd-smart-grid" aria-label="Alat PDF Pintar">
        <button type="button" className="kd-feature-card" onClick={() => onOpenSmartTool('merge')}>
          <span className="kd-card-corner-badge free">GRATIS</span>
          <span className="kd-f-icon icon-blue">
            <FilePlus2 size={20} />
          </span>
          <div className="kd-f-text">
            <strong>Gabung PDF</strong>
            <span>Satukan banyak file</span>
          </div>
        </button>

        <button type="button" className="kd-feature-card" onClick={onOpenPdfConverter}>
          {!isPro && <span className="kd-card-corner-badge pro">PRO</span>}
          <span className="kd-f-icon icon-teal">
            <FileSpreadsheet size={20} />
          </span>
          <div className="kd-f-text">
            <strong>PDF → Office</strong>
            <span>Ke Word & Excel</span>
          </div>
        </button>

        <button type="button" className="kd-feature-card" onClick={() => onOpenSmartTool('split')}>
          {!isPro && <span className="kd-card-corner-badge pro">PRO</span>}
          <span className="kd-f-icon icon-amber">
            <Scissors size={20} />
          </span>
          <div className="kd-f-text">
            <strong>Pisah PDF</strong>
            <span>Ambil halaman</span>
          </div>
        </button>

        <button
          type="button"
          className="kd-feature-card"
          onClick={() => onOpenSmartTool('compress')}
        >
          {!isPro && <span className="kd-card-corner-badge pro">PRO</span>}
          <span className="kd-f-icon icon-red">
            <Minimize2 size={20} />
          </span>
          <div className="kd-f-text">
            <strong>Kompres PDF</strong>
            <span>Perkecil ukuran</span>
          </div>
        </button>

        <button
          type="button"
          className="kd-feature-card"
          onClick={() => onOpenSmartTool('organize')}
        >
          {!isPro && <span className="kd-card-corner-badge pro">PRO</span>}
          <span className="kd-f-icon icon-mint">
            <RotateCw size={20} />
          </span>
          <div className="kd-f-text">
            <strong>Atur Halaman</strong>
            <span>Putar & hapus</span>
          </div>
        </button>

        <button
          type="button"
          className="kd-feature-card"
          onClick={() => onOpenSmartTool('watermark')}
        >
          {!isPro && <span className="kd-card-corner-badge pro">PRO</span>}
          <span className="kd-f-icon icon-purple">
            <Shield size={20} />
          </span>
          <div className="kd-f-text">
            <strong>Watermark</strong>
            <span>Stempel pelindung</span>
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
  deviceInfo: DeviceInfo;
  isOnline: boolean;
  notifEnabled: boolean;
  onToggleNotifications: () => void;
  onTestNotification: () => void;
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
  deviceInfo,
  isOnline,
  notifEnabled,
  onToggleNotifications,
  onTestNotification,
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

      {/* Account & Detected Device Card */}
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
                    ? 'Semua fitur & Mode Offline aktif'
                    : `Aktif s/d ${license.expiresAt ? formatIndonesianDate(license.expiresAt) : '-'}`
                  : `Kuota bulan ini: ${usage.count} / ${usage.limit} dok`}
              </span>
            </div>
          </div>

          <span className={`kd-net-badge ${isOnline ? 'online' : 'offline'}`}>
            {isOnline ? <Wifi size={12} /> : <WifiOff size={12} />}
            <span>{isOnline ? 'Online' : 'Offline'}</span>
          </span>
        </div>

        <div className="kd-device-detect-box">
          <div className="kd-device-detect-head">
            <Smartphone size={15} />
            <strong>Perangkat Terdeteksi</strong>
          </div>
          <div className="kd-device-detect-grid">
            <div>
              <small>Perangkat</small>
              <span>{deviceInfo.modelHint}</span>
            </div>
            <div>
              <small>Mode</small>
              <span>
                {deviceInfo.runtime} ({deviceInfo.browser})
              </span>
            </div>
            <div>
              <small>ID Perangkat</small>
              <span>{deviceId}</span>
            </div>
            <div>
              <small>Mode Offline</small>
              <span>{license.isPro ? 'Aktif (Pro)' : 'Khusus Pro'}</span>
            </div>
          </div>
        </div>

        <div className="kd-license-actions">
          <button
            type="button"
            className="kd-btn kd-btn-primary cs-btn-sm"
            onClick={() => onOpenUpgradeModal('plans')}
          >
            <Crown size={14} />
            <span>{license.isPro ? 'Detail Paket' : 'Upgrade Pro'}</span>
          </button>
          <button
            type="button"
            className="cs-btn cs-btn-secondary cs-btn-sm"
            onClick={() => onOpenUpgradeModal('activate')}
          >
            <KeyRound size={14} />
            <span>{license.isPro ? 'Ganti Kode' : 'Aktivasi Kode'}</span>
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
            <strong>Notifikasi ke HP</strong>
            <span>Kirim notifikasi saat scan, OCR & ekspor PDF selesai</span>
          </div>
          <div className="kd-setting-btn-group">
            {notifEnabled && (
              <button
                type="button"
                className="kd-setting-pill subtle"
                onClick={onTestNotification}
              >
                <span>Tes</span>
              </button>
            )}
            <button
              type="button"
              className={`kd-setting-pill ${notifEnabled ? 'active' : ''}`}
              onClick={onToggleNotifications}
            >
              {notifEnabled ? <Bell size={15} /> : <BellOff size={15} />}
              <span>{notifEnabled ? 'Aktif' : 'Aktifkan'}</span>
            </button>
          </div>
        </div>

        <div className="kd-setting-row">
          <div>
            <strong>Tampilan Aplikasi</strong>
            <span>Pilih tema terang atau mode gelap</span>
          </div>
          <button type="button" className="kd-setting-pill" onClick={onToggleTheme}>
            {theme === 'light' ? <Moon size={15} /> : <Sun size={15} />}
            <span>{theme === 'light' ? 'Gelap' : 'Terang'}</span>
          </button>
        </div>

        <div className="kd-setting-row">
          <div>
            <strong>Filter Bawaan Saat Scan</strong>
            <span>Otomatis diterapkan setelah dokumen difoto</span>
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
            <span>Bahasa pengenalan teks & struktur surat</span>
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
            <span>Tersimpan privat di perangkat ini saja</span>
          </div>
          <button
            type="button"
            className="kd-setting-pill danger"
            disabled={historyCount === 0}
            onClick={onClearHistory}
          >
            <Trash2 size={15} />
            <span>Hapus</span>
          </button>
        </div>
      </div>
    </div>
  );
}
