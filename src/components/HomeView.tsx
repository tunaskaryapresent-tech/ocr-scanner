import { useRef, useState } from 'react';
import type { DragEvent } from 'react';
import {
  ChevronRight,
  Crown,
  FileSpreadsheet,
  History,
  Image as ImageIcon,
  Layers,
  Menu,
  Sparkles,
  Type,
} from 'lucide-react';
import type { ScannedPage } from '../types/ocr';
import type { MonthlyUsage } from '../utils/licenseManager';
import { BrandLogo } from './BrandLogo';

interface HomeViewProps {
  docTitle: string;
  pages: ScannedPage[];
  historyCount: number;
  isPro: boolean;
  usage: MonthlyUsage;
  onOpenCamera: (batchMode: boolean) => void;
  onAddFiles: (files: FileList | File[]) => void;
  onOpenPdfConverter: () => void;
  onOpenFilesTab: () => void;
  onOpenUpgradeModal: () => void;
  onOpenSettingsTab: () => void;
  onLoadSample: () => void;
  onResumeDocument: () => void;
}

export function HomeView({
  docTitle,
  pages,
  historyCount,
  isPro,
  usage,
  onOpenCamera,
  onAddFiles,
  onOpenPdfConverter,
  onOpenFilesTab,
  onOpenUpgradeModal,
  onOpenSettingsTab,
  onLoadSample,
  onResumeDocument,
}: HomeViewProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const ocrFileRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);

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
          if (e.target.files?.length) onAddFiles(e.target.files);
          e.target.value = '';
        }}
      />

      {/* Mobile Header matching KlikDo mockup (Hamburger + Crown) */}
      <div className="kd-mobile-top">
        <button
          type="button"
          className="kd-plain-icon-btn"
          onClick={onOpenSettingsTab}
          aria-label="Pengaturan"
        >
          <Menu size={23} />
        </button>

        <div className="kd-wordmark-mini">
          <BrandLogo size={28} />
          <span className="kd-wordmark-text">
            Klik<strong>Do</strong>
          </span>
        </div>

        <button
          type="button"
          className={`kd-crown-btn ${isPro ? 'is-pro' : ''}`}
          onClick={onOpenUpgradeModal}
          aria-label={isPro ? 'KlikDo Pro Aktif' : 'Upgrade ke KlikDo Pro'}
          title={isPro ? 'KlikDo Pro Aktif' : 'Upgrade ke KlikDo Pro'}
        >
          <Crown size={22} />
        </button>
      </div>

      {/* Greeting Header (Exact match: "Halo!" + "Siap memindai dokumen hari ini?") */}
      <div className="kd-greeting-row">
        <div className="kd-greeting">
          <h2>Halo!</h2>
          <p>Siap memindai dokumen hari ini?</p>
        </div>

        <button
          type="button"
          className={`kd-quota-chip ${isPro ? 'pro' : usage.isExceeded ? 'warn' : ''}`}
          onClick={onOpenUpgradeModal}
        >
          <Crown size={13} />
          <span>
            {isPro
              ? 'Pro Aktif'
              : `${usage.count}/${usage.limit} Dok`}
          </span>
        </button>
      </div>

      {/* Signature Vivid Royal-Blue Hero Scan Card */}
      <section className="kd-hero-card">
        <div className="kd-hero-lens" onClick={() => onOpenCamera(false)} role="button" tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && onOpenCamera(false)}>
          <BrandLogo size={76} variant="ghost" />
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
          <button type="button" className="kd-hero-chip" onClick={onLoadSample}>
            <Sparkles size={14} />
            <span>Coba Demo</span>
          </button>
        </div>
      </section>

      {/* Active Session Quick Resume Pill (if user has open pages) */}
      {pages.length > 0 && (
        <button type="button" className="kd-resume-bar" onClick={onResumeDocument}>
          <div className="kd-resume-thumb">
            {pages[0].thumbnailUrl && <img src={pages[0].thumbnailUrl} alt="" />}
          </div>
          <div className="kd-resume-copy">
            <strong>{docTitle}</strong>
            <span>{pages.length} halaman aktif — ketuk untuk lanjut edit & simpan</span>
          </div>
          <ChevronRight size={18} />
        </button>
      )}

      {/* 2x2 Pure White Feature Cards (Exact match to KlikDo mockup!) */}
      <section className="kd-feature-grid" aria-label="Fitur utama KlikDo">
        <button
          type="button"
          className="kd-feature-card"
          onClick={() => {
            if (pages.length > 0) onResumeDocument();
            else ocrFileRef.current?.click();
          }}
        >
          <span className="kd-f-icon icon-blue">
            <Type size={21} />
          </span>
          <div className="kd-f-text">
            <strong>OCR</strong>
            <span>Ubah ke Teks</span>
          </div>
        </button>

        <button type="button" className="kd-feature-card" onClick={onOpenPdfConverter}>
          <span className="kd-f-icon icon-red">
            <FileSpreadsheet size={21} />
          </span>
          <div className="kd-f-text">
            <strong>
              PDF {!isPro && <em className="kd-pro-pill">PRO</em>}
            </strong>
            <span>Word & Excel</span>
          </div>
        </button>

        <button
          type="button"
          className="kd-feature-card"
          onClick={() => fileInputRef.current?.click()}
        >
          <span className="kd-f-icon icon-purple">
            <ImageIcon size={21} />
          </span>
          <div className="kd-f-text">
            <strong>Galeri</strong>
            <span>Impor File</span>
          </div>
        </button>

        <button type="button" className="kd-feature-card" onClick={onOpenFilesTab}>
          <span className="kd-f-icon icon-mint">
            <History size={21} />
          </span>
          <div className="kd-f-text">
            <strong>Riwayat</strong>
            <span>{historyCount > 0 ? `${historyCount} Dokumen` : 'Dokumen'}</span>
          </div>
        </button>
      </section>

      {isDragging && (
        <div className="kd-drop-overlay" aria-hidden="true">
          <ImageIcon size={40} />
          <span>Lepas gambar untuk langsung Auto-Crop & Putih Bersih</span>
        </div>
      )}
    </div>
  );
}
