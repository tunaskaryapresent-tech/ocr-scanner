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
  Gift,
  LayoutDashboard,
  LogOut,
  MessageCircle,
  Moon,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Sun,
  Trash2,
  Zap,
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
  PAYMENT_CONFIG,
  buildWhatsAppSupportUrl,
  formatActiveUntil,
  formatPlanLabel,
  type LicenseStatus,
  type MonthlyUsage,
} from '../utils/licenseManager';
import { COMMISSION_PERCENT } from '../utils/referral';
import { DriveBackupCard } from './DriveBackupCard';
import type { LegalDocKind } from './LegalHelpModal';
import { GoogleLogoSvg } from './UpgradeProModal';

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

      <h3 className="kd-settings-title">Akun</h3>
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
            {isPro ? <ShieldCheck size={15} /> : <Zap size={15} />}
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

      <h3 className="kd-settings-title">Scan & dokumen</h3>
      <div className="kd-settings-card">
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
            <strong>Bahasa Dokumen</strong>
            <span>Dipakai saat membaca teks dari foto</span>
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
            <strong>Dokumen Tersimpan ({historyCount})</strong>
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

      <h3 className="kd-settings-title">Tampilan & aplikasi</h3>
      <div className="kd-settings-card">
        <div className="kd-setting-row">
          <div>
            <strong>Tema</strong>
            <span>{theme === 'light' ? 'Sekarang terang' : 'Sekarang gelap'}</span>
          </div>
          <button type="button" className="kd-setting-pill" onClick={onToggleTheme}>
            {theme === 'light' ? <Moon size={15} /> : <Sun size={15} />}
            <span>{theme === 'light' ? 'Gelap' : 'Terang'}</span>
          </button>
        </div>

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
              <strong>KlikDo untuk Android</strong>
              <span>Unduh APK resmi untuk HP Android</span>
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

      <h3 className="kd-settings-title">Bantuan</h3>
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
        <div className="kd-setting-row">
          <div>
            <strong>ID Perangkat: {deviceId}</strong>
            <span>
              {deviceInfo.modelHint}, {deviceInfo.runtime}
            </span>
          </div>
          <button type="button" className="kd-setting-pill" onClick={() => void handleCopyDeviceId()}>
            {copiedId ? <Check size={15} /> : <Copy size={15} />}
            <span>{copiedId ? 'Disalin' : 'Salin'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
