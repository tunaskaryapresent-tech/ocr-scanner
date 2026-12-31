import { useState } from 'react';
import {
  Bell,
  BellOff,
  BookOpen,
  Check,
  ChevronRight,
  Copy,
  Download,
  FileCheck,
  FileImage,
  FilePlus2,
  FileSpreadsheet,
  Gift,
  IdCard,
  Images,
  Infinity as InfinityIcon,
  Layers,
  LayoutDashboard,
  Lock,
  LogOut,
  MessageCircle,
  Minimize2,
  Moon,
  QrCode,
  ScanQrCode,
  RotateCw,
  Scissors,
  Shield,
  ShieldCheck,
  Smartphone,
  Sparkles,
  SquareUserRound,
  Sun,
  Trash2,
  Wrench,
  MonitorSmartphone,
} from 'lucide-react';
import { WINDOWS_APP_URL } from '../utils/windowsApp';
import {
  FILTER_OPTIONS,
  LANGUAGE_OPTIONS,
  type DefaultFilter,
  type OcrLanguage,
} from '../types/ocr';
import type { KlikDoAuthUser } from '../utils/authAndBilling';
import type { useDriveBackup } from '../utils/useDriveBackup';
import type { DeviceInfo } from '../utils/deviceNotifier';
import {
  FREE_MONTHLY_LIMIT,
  PAYMENT_CONFIG,
  buildWhatsAppSupportUrl,
  formatIndonesianDate,
  formatActiveUntil,
  formatPlanLabel,
  formatRupiah,
  type LicenseStatus,
  type MonthlyUsage,
} from '../utils/licenseManager';
import { COMMISSION_PERCENT } from '../utils/referral';
import { DriveBackupCard } from './DriveBackupCard';
import type { LegalDocKind } from './LegalHelpModal';
import type { SmartPdfToolType } from './SmartPdfToolsModal';
import { GoogleLogoSvg } from './UpgradeProModal';

interface ToolsViewProps {
  license: LicenseStatus;
  usage: MonthlyUsage;
  onOpenUpgradeModal: (reason?: string) => void;
  onOpenPdfConverter: () => void;
  onOpenSmartTool: (tool: SmartPdfToolType) => void;
  onOpenIdCard: () => void;
  onOpenPassPhoto: () => void;
  onOpenBatchCamera: () => void;
  onOpenQrScanner: () => void;
  onOpenQrMaker: () => void;
}

/**
 * Tab 3 — KlikDo Pintar & Pro (Clean, Modern, No Crown Icon).
 */
export function ToolsView({
  license,
  usage,
  onOpenUpgradeModal,
  onOpenPdfConverter,
  onOpenSmartTool,
  onOpenIdCard,
  onOpenPassPhoto,
  onOpenBatchCamera,
  onOpenQrScanner,
  onOpenQrMaker,
}: ToolsViewProps) {
  const isPro = license.isPro;

  return (
    <div className="kd-pro-view">
      <div className="kd-pro-hero compact">
        <div className="kd-pro-hero-head">
          <div className="kd-pro-emblem">
            {isPro ? <ShieldCheck size={24} /> : <Sparkles size={24} />}
          </div>
          <div className="kd-pro-hero-copy">
            <h2>{isPro ? `KlikDo ${formatPlanLabel(license)}` : 'KlikDo Pro'}</h2>
            <p>
              {isPro
                ? `Aktif s/d ${license.expiresAt ? formatIndonesianDate(license.expiresAt) : '-'} • Semua 10 alat PDF terbuka`
                : `Gratis ${usage.count}/${FREE_MONTHLY_LIMIT} dokumen bulan ini`}
            </p>
          </div>
        </div>

        <div className="kd-pro-pill-row">
          <span>
            <InfinityIcon size={13} /> Tanpa Batas
          </span>
          <span>
            <Wrench size={13} /> 10 Alat PDF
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
        ) : (
          <button
            type="button"
            className="kd-hero-white-cta"
            onClick={() => onOpenUpgradeModal()}
          >
            <QrCode size={18} />
            <span>Upgrade Pro • {formatRupiah(PAYMENT_CONFIG.monthlyPrice)}/bln</span>
            <ChevronRight size={18} />
          </button>
        )}

        {isPro ? (
          <div className="kd-pro-sub-btns">
            <button type="button" className="kd-pro-glass-btn" onClick={onOpenBatchCamera}>
              <Layers size={15} />
              <span>Scan Banyak Halaman</span>
            </button>
          </div>
        ) : (
          <p className="kd-pro-hero-note">
            Atau {formatRupiah(PAYMENT_CONFIG.yearlyPrice)}/tahun
          </p>
        )}
      </div>

      <div className="kd-section-heading">
        <h3>Alat PDF Lengkap</h3>
        <span>{isPro ? 'Semua 10 alat terbuka' : 'Gabung & Foto→PDF gratis'}</span>
      </div>

      <section className="kd-feature-grid" aria-label="Alat PDF Pintar">
        <button type="button" className="kd-feature-card" onClick={() => onOpenSmartTool('merge')}>
          <span className="kd-card-corner-badge free">GRATIS</span>
          <span className="kd-f-icon icon-blue">
            <FilePlus2 size={19} />
          </span>
          <div className="kd-f-text">
            <strong>Gabung PDF</strong>
            <span>Satukan file</span>
          </div>
        </button>

        <button type="button" className="kd-feature-card" onClick={() => onOpenSmartTool('img2pdf')}>
          <span className="kd-card-corner-badge free">GRATIS</span>
          <span className="kd-f-icon icon-mint">
            <Images size={19} />
          </span>
          <div className="kd-f-text">
            <strong>Foto → PDF</strong>
            <span>Galeri ke PDF</span>
          </div>
        </button>

        <button type="button" className="kd-feature-card" onClick={onOpenIdCard}>
          {!isPro && <span className="kd-card-corner-badge pro">PRO</span>}
          <span className="kd-f-icon icon-blue">
            <IdCard size={19} />
          </span>
          <div className="kd-f-text">
            <strong>KTP → A4</strong>
            <span>Siap cetak</span>
          </div>
        </button>

        <button type="button" className="kd-feature-card" onClick={onOpenPassPhoto}>
          {!isPro && <span className="kd-card-corner-badge pro">PRO</span>}
          <span className="kd-f-icon icon-red">
            <SquareUserRound size={19} />
          </span>
          <div className="kd-f-text">
            <strong>Pas Foto</strong>
            <span>2x3, 3x4, 4x6</span>
          </div>
        </button>

        <button type="button" className="kd-feature-card" onClick={onOpenPdfConverter}>
          {!isPro && <span className="kd-card-corner-badge pro">PRO</span>}
          <span className="kd-f-icon icon-teal">
            <FileSpreadsheet size={19} />
          </span>
          <div className="kd-f-text">
            <strong>PDF → Office</strong>
            <span>Word & Excel</span>
          </div>
        </button>

        <button
          type="button"
          className="kd-feature-card"
          onClick={() => onOpenSmartTool('protect')}
        >
          {!isPro && <span className="kd-card-corner-badge pro">PRO</span>}
          <span className="kd-f-icon icon-slate">
            <Lock size={19} />
          </span>
          <div className="kd-f-text">
            <strong>Kunci PDF</strong>
            <span>Pakai password</span>
          </div>
        </button>

        <button
          type="button"
          className="kd-feature-card"
          onClick={() => onOpenSmartTool('compress')}
        >
          {!isPro && <span className="kd-card-corner-badge pro">PRO</span>}
          <span className="kd-f-icon icon-red">
            <Minimize2 size={19} />
          </span>
          <div className="kd-f-text">
            <strong>Kompres PDF</strong>
            <span>Perkecil file</span>
          </div>
        </button>

        <button
          type="button"
          className="kd-feature-card"
          onClick={() => onOpenSmartTool('pdf2jpg')}
        >
          {!isPro && <span className="kd-card-corner-badge pro">PRO</span>}
          <span className="kd-f-icon icon-blue">
            <FileImage size={19} />
          </span>
          <div className="kd-f-text">
            <strong>PDF → JPG</strong>
            <span>Jadi gambar</span>
          </div>
        </button>

        <button type="button" className="kd-feature-card" onClick={() => onOpenSmartTool('split')}>
          {!isPro && <span className="kd-card-corner-badge pro">PRO</span>}
          <span className="kd-f-icon icon-amber">
            <Scissors size={19} />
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
            <RotateCw size={19} />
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
            <Shield size={19} />
          </span>
          <div className="kd-f-text">
            <strong>Watermark</strong>
            <span>Beri stempel</span>
          </div>
        </button>
      </section>

      <div className="kd-section-heading">
        <h3>Alat QR</h3>
        <span>Gratis, tanpa kuota</span>
      </div>

      <section className="kd-feature-grid" aria-label="Alat QR">
        <button type="button" className="kd-feature-card" onClick={onOpenQrScanner}>
          <span className="kd-card-corner-badge free">GRATIS</span>
          <span className="kd-f-icon icon-blue">
            <ScanQrCode size={19} />
          </span>
          <div className="kd-f-text">
            <strong>Pindai QR</strong>
            <span>Kamera & galeri</span>
          </div>
        </button>

        <button type="button" className="kd-feature-card" onClick={onOpenQrMaker}>
          <span className="kd-card-corner-badge free">GRATIS</span>
          <span className="kd-f-icon icon-teal">
            <QrCode size={19} />
          </span>
          <div className="kd-f-text">
            <strong>Buat QR</strong>
            <span>Tautan & WiFi</span>
          </div>
        </button>
      </section>
    </div>
  );
}

interface SettingsViewProps {
  theme: 'light' | 'dark';
  defaultFilter: DefaultFilter;
  defaultLanguage: OcrLanguage;
  autoFiling: boolean;
  historyCount: number;
  authUser: KlikDoAuthUser | null;
  authBusy: boolean;
  /** Null while the server is not set up for it, or for guests */
  driveBackup: ReturnType<typeof useDriveBackup> | null;
  license: LicenseStatus;
  usage: MonthlyUsage;
  deviceId: string;
  deviceInfo: DeviceInfo;
  notifEnabled: boolean;
  canInstallPwa: boolean;
  onInstallPwa: () => void;
  onSignInGoogle: () => void;
  onSignOut: () => void;
  onOpenAdminPortal: () => void;
  /** Proofs of transfer an admin still has to check */
  transfersWaiting: number;
  onOpenInvite: () => void;
  onOpenDeviceLink: () => void;
  onOpenLegalDoc: (kind: LegalDocKind) => void;
  onToggleNotifications: () => void;
  onTestNotification: () => void;
  onOpenUpgradeModal: () => void;
  onToggleTheme: () => void;
  onDefaultFilterChange: (f: DefaultFilter) => void;
  onAutoFilingChange: (isOn: boolean) => void;
  onDefaultLanguageChange: (l: OcrLanguage) => void;
  onClearHistory: () => void;
  onNotify: (msg: string) => void;
}

export function SettingsView({
  theme,
  defaultFilter,
  defaultLanguage,
  autoFiling,
  historyCount,
  authUser,
  authBusy,
  driveBackup,
  license,
  usage,
  deviceId,
  deviceInfo,
  notifEnabled,
  canInstallPwa,
  onInstallPwa,
  onSignInGoogle,
  onSignOut,
  onOpenAdminPortal,
  transfersWaiting,
  onOpenInvite,
  onOpenDeviceLink,
  onOpenLegalDoc,
  onToggleNotifications,
  onTestNotification,
  onOpenUpgradeModal,
  onToggleTheme,
  onDefaultFilterChange,
  onAutoFilingChange,
  onDefaultLanguageChange,
  onClearHistory,
  onNotify,
}: SettingsViewProps) {
  const [copiedId, setCopiedId] = useState(false);
  const supportUrl = buildWhatsAppSupportUrl(deviceId);
  const isPro = license.isPro;

  const quotaPct = Math.min(100, Math.round((usage.count / Math.max(1, usage.limit)) * 100));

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

      {/* Modern Google Account & Plan Membership Card */}
      <section className={`kd-account-card ${isPro ? 'is-pro' : 'is-free'}`}>
        <div className="kd-account-head">
          {authUser?.avatarUrl ? (
            <img
              src={authUser.avatarUrl}
              alt={authUser.fullName}
              className="kd-account-avatar"
              referrerPolicy="no-referrer"
            />
          ) : (
            <div className="kd-account-emblem" aria-hidden="true">
              {isPro ? <ShieldCheck size={24} strokeWidth={2.2} /> : <Sparkles size={24} strokeWidth={2.2} />}
            </div>
          )}

          <div className="kd-account-identity">
            <div className="kd-account-badge-row">
              <span className="kd-account-plan-pill">
                {isPro ? formatPlanLabel(license).toUpperCase() : 'PAKET GRATIS'}
              </span>
              {authUser?.isAdmin && <span className="kd-account-plan-pill admin">ADMIN</span>}
            </div>
            <h3>
              {authUser
                ? authUser.fullName
                : isPro
                  ? `KlikDo ${formatPlanLabel(license)}`
                  : 'Mode Tamu (Gratis)'}
            </h3>
            {authUser && (
              <p>
                {authUser.email.split('@')[0]}
                <wbr />@{authUser.email.split('@')[1]}
              </p>
            )}
            <p>
              {authUser
                ? isPro
                  ? `Aktif s/d ${formatActiveUntil(license)}`
                  : `Sisa ${usage.remaining}/${usage.limit} dokumen HD bulan ini`
                : `${usage.remaining > 0 ? `Sisa ${usage.remaining}` : 'Kuota habis'} dari ${usage.limit} dokumen HD bulan ini`}
            </p>
          </div>
        </div>

        {/* Visual Quota Meter for Free Users */}
        {!isPro && (
          <div className="kd-account-meter">
            <div className="kd-account-meter-meta">
              <span>Pemakaian Bulan Ini</span>
              <strong>
                {usage.count} / {usage.limit} dok
              </strong>
            </div>
            <div className="kd-account-meter-track">
              <div
                className={`kd-account-meter-fill ${usage.isExceeded ? 'danger' : ''}`}
                style={{ width: `${quotaPct}%` }}
              />
            </div>
          </div>
        )}

        {/* Clean 2-Column Device Panel */}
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
            <span>{authUser ? 'Tersinkron ke Akun Google' : 'Login Google untuk sinkronisasi'}</span>
          </div>
        </div>

        {/* Admin Portal Quick Launch (Visible ONLY to Admin Google Accounts) */}
        {authUser?.isAdmin && (
          <button
            type="button"
            className="kd-account-admin-cta"
            onClick={onOpenAdminPortal}
          >
            <LayoutDashboard size={16} />
            <span>
              {transfersWaiting > 0
                ? `Portal Admin: ${transfersWaiting} pembayaran menunggu`
                : 'Buka Portal Admin KlikDo'}
            </span>
            <ChevronRight size={16} />
          </button>
        )}

        {/* Clean Balanced Action Buttons */}
        <div className="kd-account-actions">
          <button
            type="button"
            className="kd-account-btn primary"
            onClick={onOpenUpgradeModal}
          >
            <QrCode size={15} />
            <span>{isPro ? 'Perpanjang Pro' : 'Upgrade Pro'}</span>
          </button>

          {!authUser ? (
            <button
              type="button"
              className="kd-account-btn google"
              disabled={authBusy}
              onClick={onSignInGoogle}
            >
              <GoogleLogoSvg />
              <span>{authBusy ? 'Menghubungkan...' : 'Masuk Google'}</span>
            </button>
          ) : (
            <button type="button" className="kd-account-btn secondary" onClick={onSignOut}>
              <LogOut size={15} />
              <span>Keluar Akun</span>
            </button>
          )}
        </div>
      </section>

      <button type="button" className="kd-invite-bar" onClick={onOpenDeviceLink}>
        <span className="kd-f-icon icon-teal">
          <MonitorSmartphone size={20} />
        </span>
        <div>
          <strong>Kirim ke Perangkat</strong>
          <span>Kirim file antara HP dan komputer dengan akun yang sama</span>
        </div>
        <ChevronRight size={18} />
      </button>

      <button type="button" className="kd-invite-bar" onClick={onOpenInvite}>
        <span className="kd-f-icon icon-blue">
          <Gift size={20} />
        </span>
        <div>
          <strong>Affiliate KlikDo</strong>
          <span>Ajak teman, dapat komisi {COMMISSION_PERCENT}% dari langganannya</span>
        </div>
        <ChevronRight size={18} />
      </button>

      {authUser && driveBackup && (
        <DriveBackupCard
          state={driveBackup.state}
          isPro={isPro}
          onConnect={(intent) => void driveBackup.connect(intent)}
          onRun={(intent) => void driveBackup.run(intent)}
          onDisconnect={driveBackup.disconnect}
          onOpenUpgradeModal={onOpenUpgradeModal}
        />
      )}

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
            onChange={(e) => onDefaultFilterChange(e.target.value as DefaultFilter)}
          >
            <option value="auto">Otomatis (terbaik)</option>
            {FILTER_OPTIONS.map((f) => (
              <option key={f.value} value={f.value}>
                {f.label}
              </option>
            ))}
          </select>
        </div>

        <div className="kd-setting-row">
          <div>
            <strong>Nama & Folder Otomatis</strong>
            <span>Hasil scan dikenali di perangkat, lalu diberi nama dan folder</span>
          </div>
          <button
            type="button"
            className={`kd-setting-pill ${autoFiling ? 'active' : ''}`}
            aria-pressed={autoFiling}
            onClick={() => onAutoFilingChange(!autoFiling)}
          >
            {autoFiling ? 'Aktif' : 'Aktifkan'}
          </button>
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
            <strong>Dokumen & Riwayat Lokal ({historyCount} item)</strong>
            <span>
              {driveBackup?.state.connection
                ? 'Tersimpan di perangkat ini dan Google Drive Anda'
                : 'Tersimpan privat di perangkat ini saja'}
            </span>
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
        <div className="kd-settings-card">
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

          {deviceInfo.os === 'Windows' && deviceInfo.runtime !== 'Aplikasi Windows' && (
            <div className="kd-setting-row">
              <div>
                <strong>KlikDo untuk Windows</strong>
                <span>Scan langsung dari mesin scanner</span>
              </div>
              <a href={WINDOWS_APP_URL} className="kd-setting-pill" style={{ textDecoration: 'none' }}>
                <Download size={14} />
                <span>Unduh</span>
              </a>
            </div>
          )}
        </div>
      )}

      {/* Official Legal & Support Links */}
      <div className="kd-settings-card">
        <button type="button" className="kd-link-row" onClick={() => onOpenLegalDoc('privacy')}>
          <ShieldCheck size={17} />
          <span>Kebijakan Privasi</span>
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
