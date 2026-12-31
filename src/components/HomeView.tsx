import { useRef, useState } from 'react';
import type { DragEvent } from 'react';
import {
  ChevronRight,
  FileSpreadsheet,
  FileText,
  IdCard,
  Image as ImageIcon,
  Layers,
  Printer,
  QrCode,
  ScanQrCode,
  ShieldCheck,
  SquareUserRound,
  Type,
  Zap,
  MonitorSmartphone,
} from 'lucide-react';
import type { ScannedPage } from '../types/ocr';
import type { DocumentSummary } from '../utils/documentLibrary';
import type { LicenseStatus, MonthlyUsage } from '../utils/licenseManager';
import type { InfoBannerId } from '../utils/banners';
import { BrandLogo } from './BrandLogo';
import { InfoBanner } from './InfoBanner';
import { ProReminderBanner } from './ProReminderBanner';
import { UpdateBanner } from './UpdateBanner';

const RECENT_COUNT = 3;

interface HomeViewProps {
  docTitle: string;
  pages: ScannedPage[];
  /** Saved documents, newest first, without the open one */
  recentDocuments: DocumentSummary[];
  license: LicenseStatus;
  usage: MonthlyUsage;
  onOpenCamera: (batchMode: boolean) => void;
  onAddFiles: (files: FileList | File[]) => void;
  onOpenOcrFromHome: (files?: FileList | File[]) => void;
  onOpenPdfConverter: () => void;
  /** Missing on phones, which cannot reach a scanner */
  onOpenMachineScan?: () => void;
  onOpenQrScanner: () => void;
  onOpenQrMaker: () => void;
  onOpenFilesTab: () => void;
  onOpenDocument: (id: string) => void;
  onOpenUpgradeModal: () => void;
  onOpenToolsTab: () => void;
  onOpenIdCard: () => void;
  onOpenPassPhoto: () => void;
  onOpenInfoBanner: (id: InfoBannerId) => void;
  canInstallWindowsApp: boolean;
  onOpenDeviceLink: () => void;
  onResumeDocument: () => void;
}

export function HomeView({
  docTitle,
  pages,
  recentDocuments,
  license,
  usage,
  onOpenCamera,
  onAddFiles,
  onOpenOcrFromHome,
  onOpenPdfConverter,
  onOpenMachineScan,
  onOpenQrScanner,
  onOpenQrMaker,
  onOpenFilesTab,
  onOpenDocument,
  onOpenUpgradeModal,
  onOpenToolsTab,
  onOpenIdCard,
  onOpenPassPhoto,
  onOpenInfoBanner,
  canInstallWindowsApp,
  onOpenDeviceLink,
  onResumeDocument,
}: HomeViewProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const ocrFileRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const isPro = license.isPro;

  const tools = [
    { label: 'KTP ke A4', detail: 'Siap cetak', icon: IdCard, color: 'blue', isPro: true, open: onOpenIdCard },
    { label: 'Pas Foto', detail: '2x3, 3x4, 4x6', icon: SquareUserRound, color: 'red', isPro: true, open: onOpenPassPhoto },
    { label: 'PDF ke Word', detail: 'Bisa juga Excel', icon: FileSpreadsheet, color: 'teal', isPro: true, open: onOpenPdfConverter },
    {
      label: 'Foto ke Teks',
      detail: 'Salin tulisan',
      icon: Type,
      color: 'purple',
      open: () => {
        if (pages.length > 0) onOpenOcrFromHome();
        else ocrFileRef.current?.click();
      },
    },
    { label: 'Pindai QR', detail: 'Kamera & galeri', icon: ScanQrCode, color: 'mint', open: onOpenQrScanner },
    { label: 'Buat QR', detail: 'Tautan & WiFi', icon: QrCode, color: 'amber', open: onOpenQrMaker },
  ];

  const quotaChip = (
    <button
      type="button"
      className={`kd-quota-chip ${isPro ? 'pro' : usage.isExceeded ? 'warn' : ''}`}
      onClick={onOpenUpgradeModal}
    >
      {isPro ? <ShieldCheck size={13} /> : null}
      <span>{isPro ? 'Pro Aktif' : `Gratis ${usage.count}/${usage.limit}`}</span>
    </button>
  );

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const files = Array.from(e.dataTransfer.files || []).filter((f) =>
      f.type.startsWith('image/'),
    );
    if (files.length > 0) {
      onAddFiles(files);
    }
  };

  return (
    <div
      className={`kd-home ${isDragging ? 'kd-dragging' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={handleDrop}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        className="sr-only"
        onChange={(e) => {
          if (e.target.files?.length) onAddFiles(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={ocrFileRef}
        type="file"
        accept="image/*"
        className="sr-only"
        onChange={(e) => {
          if (e.target.files?.length) onOpenOcrFromHome(e.target.files);
          e.target.value = '';
        }}
      />

      <div className="kd-greeting-row">
        <div className="kd-greeting">
          <h2>Halo!</h2>
          <p>Siap memindai dokumen hari ini?</p>
        </div>

        <div className="kd-greeting-plan">
          {quotaChip}
          {!isPro && (
            <button type="button" className="kd-header-plan-pill" onClick={onOpenUpgradeModal}>
              <Zap size={13} />
              <span>Pro</span>
            </button>
          )}
        </div>
      </div>

      {/* Signature Vivid Royal-Blue Hero Scan Card */}
      <section className="kd-hero-card">
        <div
          className="kd-hero-lens"
          onClick={() => onOpenCamera(false)}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => e.key === 'Enter' && onOpenCamera(false)}
        >
          <BrandLogo size={50} variant="ghost" />
        </div>

        <button
          type="button"
          className="kd-hero-cta"
          onClick={() => onOpenCamera(false)}
        >
          <span>Mulai Scan</span>
          <ChevronRight size={19} />
        </button>

        <div className="kd-hero-sub-actions">
          <button
            type="button"
            className="kd-hero-chip"
            onClick={() => onOpenCamera(true)}
          >
            <Layers size={14} />
            <span>Banyak Halaman</span>
          </button>
          <button
            type="button"
            className="kd-hero-chip"
            onClick={() => fileInputRef.current?.click()}
          >
            <ImageIcon size={14} />
            <span>Impor Galeri</span>
          </button>
        </div>
      </section>

      {/* Active Session Quick Resume Pill */}
      {pages.length > 0 && (
        <button type="button" className="kd-resume-bar" onClick={onResumeDocument}>
          <div className="kd-resume-thumb">
            {pages[0].thumbnailUrl && <img src={pages[0].thumbnailUrl} alt="" />}
          </div>
          <div className="kd-resume-copy">
            <strong>{docTitle}</strong>
            <span>{pages.length} halaman aktif — ketuk untuk lanjut</span>
          </div>
          <ChevronRight size={18} />
        </button>
      )}

      <UpdateBanner />

      <ProReminderBanner license={license} onRenew={onOpenUpgradeModal} />

      {recentDocuments.length > 0 && (
        <section className="kd-home-recent" aria-label="Dokumen terakhir">
          <div className="kd-home-section-head">
            <h3>Dokumen terakhir</h3>
            <button type="button" onClick={onOpenFilesTab}>
              Lihat semua
            </button>
          </div>
          {recentDocuments.slice(0, RECENT_COUNT).map((doc) => (
            <button
              key={doc.id}
              type="button"
              className="kd-home-doc"
              onClick={() => onOpenDocument(doc.id)}
            >
              {doc.thumbnail ? (
                <img src={doc.thumbnail} alt="" className="kd-file-thumb-img" />
              ) : (
                <span className="kd-file-badge badge-pdf-red">
                  <FileText size={20} />
                </span>
              )}
              <span className="kd-file-meta">
                <strong>{doc.title}</strong>
                <span>
                  {doc.pageCount} Halaman •{' '}
                  {new Date(doc.updatedAt).toLocaleDateString('id-ID', {
                    day: '2-digit',
                    month: 'short',
                    year: 'numeric',
                  })}
                </span>
              </span>
              <ChevronRight size={18} />
            </button>
          ))}
        </section>
      )}

      <section aria-label="Alat pilihan">
        <div className="kd-home-section-head">
          <h3>Alat pilihan</h3>
          <button type="button" onClick={onOpenToolsTab}>
            Semua alat
          </button>
        </div>
        <div className="kd-feature-grid">
          {tools.map((tool) => (
            <button key={tool.label} type="button" className="kd-feature-card" onClick={tool.open}>
              {tool.isPro && !isPro && <span className="kd-card-corner-badge pro">PRO</span>}
              <span className={`kd-f-icon icon-${tool.color}`}>
                <tool.icon size={19} />
              </span>
              <div className="kd-f-text">
                <strong>{tool.label}</strong>
                <span>{tool.detail}</span>
              </div>
            </button>
          ))}
        </div>
      </section>

      {onOpenMachineScan && (
        <button type="button" className="kd-invite-bar" onClick={onOpenMachineScan}>
          <span className="kd-f-icon icon-blue">
            <Printer size={19} />
          </span>
          <div>
            <strong>
              Scan dari Mesin{!license.machineScan && <em className="kd-pro-pill">PRO WINDOWS</em>}
            </strong>
            <span>Fujitsu, Epson, Canon, HP, Brother, dan lainnya</span>
          </div>
          <ChevronRight size={18} />
        </button>
      )}

      <div className="kd-home-links">
        <button type="button" className="kd-invite-bar" onClick={onOpenDeviceLink}>
          <span className="kd-f-icon icon-teal">
            <MonitorSmartphone size={19} />
          </span>
          <div>
            <strong>Kirim ke Perangkat</strong>
            <span>Kirim file antara HP dan komputer dengan akun yang sama</span>
          </div>
          <ChevronRight size={18} />
        </button>
      </div>

      <InfoBanner canInstallWindowsApp={canInstallWindowsApp} onOpen={onOpenInfoBanner} />

      {isDragging && (
        <div className="kd-drop-overlay" aria-hidden="true">
          <ImageIcon size={40} />
          <span>Lepas gambar untuk Auto-Crop & AI Bersih</span>
        </div>
      )}
    </div>
  );
}
