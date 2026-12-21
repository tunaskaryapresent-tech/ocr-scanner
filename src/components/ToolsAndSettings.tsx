import { useState } from 'react';
import {
  Bell,
  BellOff,
  BookOpen,
  Check,
  ChevronRight,
  Clock,
  Copy,
  Download,
  FileCheck,
  FileImage,
  FilePlus2,
  FileSpreadsheet,
  Images,
  Infinity as InfinityIcon,
  KeyRound,
  Layers,
  Lock,
  MessageCircle,
  Minimize2,
  Moon,
  RotateCw,
  Scissors,
  Shield,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Sun,
  Trash2,
  Wrench,
  Zap,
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
  PAYMENT_CONFIG,
  TRIAL_DURATION_DAYS,
  buildWhatsAppSupportUrl,
  formatIndonesianDate,
  formatTrialRemaining,
  type LicenseStatus,
  type MonthlyUsage,
} from '../utils/licenseManager';
import type { LegalDocKind } from './LegalHelpModal';
import type { SmartPdfToolType } from './SmartPdfToolsModal';

interface ToolsViewProps {
  license: LicenseStatus;
  usage: MonthlyUsage;
  onStartFreeTrial: () => void;
  onOpenUpgradeModal: (tab?: 'plans' | 'activate', reason?: string) => void;
  onOpenPdfConverter: () => void;
  onOpenSmartTool: (tool: SmartPdfToolType) => void;
  onOpenBatchCamera: () => void;
}

/**
 * Tab 3 — KlikDo Pintar & Pro (Clean, Modern, No Crown Icon).
 */
export function ToolsView({
  license,
  usage,
  onStartFreeTrial,
  onOpenUpgradeModal,
  onOpenPdfConverter,
  onOpenSmartTool,
  onOpenBatchCamera,
}: ToolsViewProps) {
  const isPro = license.isPro;
  const canTrial = !isPro && !license.trialUsed;

  return (
    <div className="kd-pro-view">
      <div className="kd-pro-hero compact">
        <div className="kd-pro-hero-head">
          <div className="kd-pro-emblem">
            {isPro ? <ShieldCheck size={24} /> : <Sparkles size={24} />}
          </div>
          <div className="kd-pro-hero-copy">
            <h2>
              {license.plan === 'trial'
                ? 'Trial Pro 3 Hari'
                : isPro
                  ? 'KlikDo Pro Aktif'
                  : 'KlikDo Pro'}
            </h2>
            <p>
              {license.plan === 'lifetime'
                ? 'Aktif Selamanya • Semua 9 alat PDF & OCR Rapi terbuka'
                : license.plan === 'trial' && license.expiresAt
                  ? `Sisa waktu: ${formatTrialRemaining(license.expiresAt)}`
                  : isPro
                    ? `Aktif s/d ${license.expiresAt ? formatIndonesianDate(license.expiresAt) : '-'}`
                    : `Gratis ${usage.count}/${FREE_MONTHLY_LIMIT} dok bulan ini`}
            </p>
          </div>
        </div>

        <div className="kd-pro-pill-row">
          <span>
            <InfinityIcon size={13} /> Tanpa Batas
          </span>
          <span>
            <Wrench size={13} /> 9 Alat PDF
          </span>
          <span>
            <ShieldCheck size={13} /> Tanpa Watermark
          </span>
        </div>

        {isPro ? (
          <button type="button" className="kd-hero-white-cta" onClick={onOpenPdfConverter}>
            <FileSpreadsheet size={18} />
            <span>Konversi PDF → Word & Excel</span>
            <ChevronRight size={18} />
          </button>
        ) : canTrial ? (
          <button type="button" className="kd-hero-white-cta" onClick={onStartFreeTrial}>
            <Clock size={18} />
            <span>Coba Pro Gratis {TRIAL_DURATION_DAYS} Hari</span>
            <ChevronRight size={18} />
          </button>
        ) : (
          <button
            type="button"
            className="kd-hero-white-cta"
            onClick={() => onOpenUpgradeModal('plans')}
          >
            <Zap size={18} />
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
                onClick={() => onOpenUpgradeModal('plans')}
              >
                <Zap size={14} />
                <span>Lihat Paket</span>
              </button>
              <button
                type="button"
                className="kd-pro-glass-btn"
                onClick={() => onOpenUpgradeModal('activate')}
              >
                <KeyRound size={14} />
                <span>Aktivasi Kode</span>
              </button>
            </>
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
        <span>{isPro ? 'Semua 9 alat terbuka' : 'Gabung & Foto→PDF gratis'}</span>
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

        <button type="button" className="kd-feature-card" onClick={() => onOpenSmartTool('img2pdf')}>
          <span className="kd-card-corner-badge free">GRATIS</span>
          <span className="kd-f-icon icon-mint">
            <Images size={20} />
          </span>
          <div className="kd-f-text">
            <strong>Foto → PDF</strong>
            <span>Galeri jadi 1 PDF</span>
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

        <button
          type="button"
          className="kd-feature-card"
          onClick={() => onOpenSmartTool('protect')}
        >
          {!isPro && <span className="kd-card-corner-badge pro">PRO</span>}
          <span className="kd-f-icon icon-slate">
            <Lock size={20} />
          </span>
          <div className="kd-f-text">
            <strong>Kunci PDF</strong>
            <span>Proteksi password</span>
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
            <span>Target &lt;200KB–1MB</span>
          </div>
        </button>

        <button
          type="button"
          className="kd-feature-card"
          onClick={() => onOpenSmartTool('pdf2jpg')}
        >
          {!isPro && <span className="kd-card-corner-badge pro">PRO</span>}
          <span className="kd-f-icon icon-blue">
            <FileImage size={20} />
          </span>
          <div className="kd-f-text">
            <strong>PDF → JPG</strong>
            <span>Simpan jadi gambar</span>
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
  notifEnabled: boolean;
  canInstallPwa: boolean;
  onInstallPwa: () => void;
  onStartFreeTrial: () => void;
  onOpenLegalDoc: (kind: LegalDocKind) => void;
  onToggleNotifications: () => void;
  onTestNotification: () => void;
  onOpenUpgradeModal: (tab?: 'plans' | 'activate') => void;
  onClearLicense: () => void;
  onToggleTheme: () => void;
  onDefaultFilterChange: (f: FilterMode) => void;
  onDefaultLanguageChange: (l: OcrLanguage) => void;
  onClearHistory: () => void;
  onNotify: (msg: string) => void;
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
  notifEnabled,
  canInstallPwa,
  onInstallPwa,
  onStartFreeTrial,
  onOpenLegalDoc,
  onToggleNotifications,
  onTestNotification,
  onOpenUpgradeModal,
  onClearLicense,
  onToggleTheme,
  onDefaultFilterChange,
  onDefaultLanguageChange,
  onClearHistory,
  onNotify,
}: SettingsViewProps) {
  const [copiedId, setCopiedId] = useState(false);
  const supportUrl = buildWhatsAppSupportUrl(deviceId);
  const isPro = license.isPro;
  const isTrial = license.plan === 'trial';
  const canStartTrial = !isPro && !license.trialUsed;

  const quotaPct = Math.min(100, Math.round((usage.count / Math.max(1, usage.limit)) * 100));
  const trialPct =
    isTrial && license.expiresAt
      ? Math.max(
          4,
          Math.min(
            100,
            Math.round(((license.expiresAt - Date.now()) / (TRIAL_DURATION_DAYS * 86400000)) * 100),
          ),
        )
      : 100;

  const handleCopyDeviceId = async () => {
    try {
      await navigator.clipboard.writeText(deviceId);
      setCopiedId(true);
      onNotify('ID Perangkat disalin');
      window.setTimeout(() => setCopiedId(false), 1800);
    } catch {
      onNotify(`ID Perangkat: ${deviceId}`);
    }
  };

  return (
    <div className="kd-settings-view">
      <div className="kd-files-header">
        <h2>Pengaturan</h2>
      </div>

      {/* Completely Redesigned Modern Account & Plan Membership Card */}
      <section className={`kd-account-card ${isPro ? 'is-pro' : 'is-free'}`}>
        <div className="kd-account-head">
          <div className="kd-account-emblem" aria-hidden="true">
            {isTrial ? (
              <Clock size={24} strokeWidth={2.2} />
            ) : isPro ? (
              <ShieldCheck size={24} strokeWidth={2.2} />
            ) : (
              <Sparkles size={24} strokeWidth={2.2} />
            )}
          </div>

          <div className="kd-account-identity">
            <div className="kd-account-badge-row">
              <span className="kd-account-plan-pill">
                {license.plan === 'lifetime'
                  ? 'PRO SELAMANYA'
                  : isTrial
                    ? 'TRIAL PRO 3 HARI'
                    : isPro
                      ? 'PRO BULANAN'
                      : 'PAKET GRATIS'}
              </span>
            </div>
            <h3>
              {license.plan === 'lifetime'
                ? 'KlikDo Pro Selamanya'
                : isTrial
                  ? 'Masa Uji Coba Pro Aktif'
                  : isPro
                    ? 'KlikDo Pro Aktif'
                    : 'KlikDo Gratis'}
            </h3>
            <p>
              {license.plan === 'lifetime'
                ? 'Semua fitur HD, 9 Alat PDF & OCR Rapi aktif permanen'
                : isTrial && license.expiresAt
                  ? `Sisa waktu: ${formatTrialRemaining(license.expiresAt)}`
                  : isPro
                    ? `Aktif s/d ${license.expiresAt ? formatIndonesianDate(license.expiresAt) : '-'}`
                    : `${usage.remaining > 0 ? `Sisa ${usage.remaining}` : 'Kuota habis'} dari ${usage.limit} dokumen HD bulan ini`}
            </p>
          </div>
        </div>

        {/* Visual Quota or Trial Progress Meter */}
        {(!isPro || isTrial) && (
          <div className="kd-account-meter">
            <div className="kd-account-meter-meta">
              <span>{isTrial ? 'Sisa Masa Trial' : 'Pemakaian Bulan Ini'}</span>
              <strong>
                {isTrial && license.expiresAt
                  ? formatTrialRemaining(license.expiresAt)
                  : `${usage.count} / ${usage.limit} dok`}
              </strong>
            </div>
            <div className="kd-account-meter-track">
              <div
                className={`kd-account-meter-fill ${!isPro && usage.isExceeded ? 'danger' : ''}`}
                style={{ width: `${isTrial ? trialPct : quotaPct}%` }}
              />
            </div>
          </div>
        )}

        {/* Clean 2-Column Device Panel with 1-Click Copy */}
        <div className="kd-account-device-strip">
          <div className="kd-account-device-cell">
            <small>
              <Smartphone size={11} /> Perangkat
            </small>
            <strong title={deviceInfo.modelHint}>{deviceInfo.modelHint}</strong>
            <span>
              {deviceInfo.runtime} • {deviceInfo.browser}
            </span>
          </div>

          <div className="kd-account-device-divider" aria-hidden="true" />

          <div className="kd-account-device-cell">
            <small>ID Perangkat</small>
            <div className="kd-account-id-row">
              <strong>{deviceId}</strong>
              <button
                type="button"
                className="kd-account-copy-btn"
                onClick={() => void handleCopyDeviceId()}
                aria-label="Salin ID Perangkat"
                title="Salin ID Perangkat"
              >
                {copiedId ? <Check size={13} /> : <Copy size={13} />}
              </button>
            </div>
            <span>Untuk aktivasi lisensi Pro</span>
          </div>
        </div>

        {/* 1-Tap 3-Day Free Trial CTA for eligible free users */}
        {canStartTrial && (
          <button
            type="button"
            className="kd-account-trial-cta"
            onClick={onStartFreeTrial}
          >
            <Clock size={16} />
            <span>Coba Pro Gratis {TRIAL_DURATION_DAYS} Hari</span>
            <ChevronRight size={16} />
          </button>
        )}

        {/* Clean Balanced Action Buttons */}
        <div className="kd-account-actions">
          <button
            type="button"
            className="kd-account-btn primary"
            onClick={() => onOpenUpgradeModal('plans')}
          >
            <Zap size={15} />
            <span>{isTrial ? 'Upgrade Permanen' : isPro ? 'Detail Paket' : 'Upgrade Pro'}</span>
          </button>
          <button
            type="button"
            className="kd-account-btn secondary"
            onClick={() => onOpenUpgradeModal('activate')}
          >
            <KeyRound size={15} />
            <span>{isPro && !isTrial ? 'Ganti Kode' : 'Aktivasi Kode'}</span>
          </button>
        </div>

        {isPro && !isTrial && (
          <button type="button" className="kd-account-deactivate" onClick={onClearLicense}>
            Nonaktifkan lisensi di perangkat ini
          </button>
        )}
      </section>

      {/* App Preferences */}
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

      {/* Official Install PWA & Download Android APK */}
      {deviceInfo.runtime !== 'APK Android' && (
        <div className="kd-settings-card" style={{ marginTop: '0.85rem' }}>
          {canInstallPwa && (
            <div className="kd-setting-row">
              <div>
                <strong>Pasang ke Layar Utama</strong>
                <span>Buka KlikDo cepat seperti aplikasi asli di HP</span>
              </div>
              <button type="button" className="kd-btn kd-btn-primary cs-btn-sm" onClick={onInstallPwa}>
                <Smartphone size={14} />
                <span>Pasang</span>
              </button>
            </div>
          )}

          <div className="kd-setting-row">
            <div>
              <strong>Aplikasi Android (KlikDo APK)</strong>
              <span>Unduh KlikDo.apk resmi & ringan untuk HP Android</span>
            </div>
            <a
              href={PAYMENT_CONFIG.apkReleaseUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="kd-setting-pill"
              style={{ textDecoration: 'none' }}
            >
              <Download size={14} />
              <span>Unduh APK</span>
            </a>
          </div>
        </div>
      )}

      {/* Official Legal & Support Links */}
      <div className="kd-settings-card" style={{ marginTop: '0.85rem' }}>
        <button type="button" className="kd-link-row" onClick={() => onOpenLegalDoc('privacy')}>
          <ShieldCheck size={17} />
          <span>Kebijakan Privasi (100% Lokal)</span>
          <ChevronRight size={16} />
        </button>
        <button type="button" className="kd-link-row" onClick={() => onOpenLegalDoc('terms')}>
          <FileCheck size={17} />
          <span>Syarat & Ketentuan</span>
          <ChevronRight size={16} />
        </button>
        <button type="button" className="kd-link-row" onClick={() => onOpenLegalDoc('guide')}>
          <BookOpen size={17} />
          <span>Panduan Singkat</span>
          <ChevronRight size={16} />
        </button>
        <a
          href={supportUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="kd-link-row"
        >
          <MessageCircle size={17} />
          <span>Hubungi Bantuan KlikDo</span>
          <ChevronRight size={16} />
        </a>
      </div>
    </div>
  );
}
