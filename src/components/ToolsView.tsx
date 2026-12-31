import {
  FileImage,
  FilePlus2,
  FileSpreadsheet,
  IdCard,
  Images,
  Lock,
  Minimize2,
  QrCode,
  RotateCw,
  ScanQrCode,
  Scissors,
  Shield,
  ShieldCheck,
  SquareUserRound,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import {
  PAYMENT_CONFIG,
  formatActiveUntil,
  formatPlanLabel,
  formatRupiah,
  type LicenseStatus,
  type MonthlyUsage,
} from '../utils/licenseManager';
import type { SmartPdfToolType } from './SmartPdfToolsModal';

interface ToolsViewProps {
  license: LicenseStatus;
  usage: MonthlyUsage;
  onOpenUpgradeModal: () => void;
  onOpenPdfConverter: () => void;
  onOpenSmartTool: (tool: SmartPdfToolType) => void;
  onOpenIdCard: () => void;
  onOpenPassPhoto: () => void;
  onOpenQrScanner: () => void;
  onOpenQrMaker: () => void;
}

interface Tool {
  label: string;
  detail: string;
  icon: LucideIcon;
  color: string;
  isFree?: boolean;
  open: () => void;
}

/** Tab "Alat": every tool, grouped by what the user wants to do */
export function ToolsView({
  license,
  usage,
  onOpenUpgradeModal,
  onOpenPdfConverter,
  onOpenSmartTool,
  onOpenIdCard,
  onOpenPassPhoto,
  onOpenQrScanner,
  onOpenQrMaker,
}: ToolsViewProps) {
  const { isPro } = license;
  const smart = (tool: SmartPdfToolType) => () => onOpenSmartTool(tool);

  const groups: { title: string; tools: Tool[] }[] = [
    {
      title: 'Siap cetak',
      tools: [
        { label: 'KTP ke A4', detail: 'Depan & belakang', icon: IdCard, color: 'blue', open: onOpenIdCard },
        { label: 'Pas Foto', detail: '2x3, 3x4, 4x6', icon: SquareUserRound, color: 'red', open: onOpenPassPhoto },
      ],
    },
    {
      title: 'Ubah format',
      tools: [
        { label: 'PDF ke Word', detail: 'Bisa juga Excel', icon: FileSpreadsheet, color: 'teal', open: onOpenPdfConverter },
        { label: 'PDF ke JPG', detail: 'Jadi gambar', icon: FileImage, color: 'blue', open: smart('pdf2jpg') },
        { label: 'Foto ke PDF', detail: 'Dari galeri', icon: Images, color: 'mint', isFree: true, open: smart('img2pdf') },
      ],
    },
    {
      title: 'Atur PDF',
      tools: [
        { label: 'Gabung PDF', detail: 'Satukan file', icon: FilePlus2, color: 'blue', isFree: true, open: smart('merge') },
        { label: 'Pisah PDF', detail: 'Ambil halaman', icon: Scissors, color: 'amber', open: smart('split') },
        { label: 'Atur Halaman', detail: 'Putar & hapus', icon: RotateCw, color: 'mint', open: smart('organize') },
        { label: 'Kompres PDF', detail: 'Perkecil file', icon: Minimize2, color: 'red', open: smart('compress') },
        { label: 'Kunci PDF', detail: 'Pakai password', icon: Lock, color: 'slate', open: smart('protect') },
        { label: 'Watermark', detail: 'Beri stempel', icon: Shield, color: 'purple', open: smart('watermark') },
      ],
    },
    {
      title: 'Kode QR',
      tools: [
        { label: 'Pindai QR', detail: 'Kamera & galeri', icon: ScanQrCode, color: 'blue', isFree: true, open: onOpenQrScanner },
        { label: 'Buat QR', detail: 'Tautan & WiFi', icon: QrCode, color: 'teal', isFree: true, open: onOpenQrMaker },
      ],
    },
  ];

  return (
    <div className="kd-tools-view">
      <div className="kd-files-header">
        <h2>Alat</h2>
      </div>

      {isPro ? (
        <p className="kd-tools-plan">
          <ShieldCheck size={18} />
          <span>
            <strong>KlikDo {formatPlanLabel(license)}</strong> aktif s/d {formatActiveUntil(license)}
          </span>
        </p>
      ) : (
        <button type="button" className="kd-tools-plan free" onClick={onOpenUpgradeModal}>
          <Zap size={18} />
          <span>
            <strong>Buka semua alat, mulai <b>{formatRupiah(PAYMENT_CONFIG.monthlyPrice)}/bulan</b></strong>
            Gratis {usage.count}/{usage.limit} dokumen bulan ini
          </span>
          <em>Upgrade</em>
        </button>
      )}

      {groups.map((group) => (
        <section key={group.title} aria-label={group.title}>
          <div className="kd-section-heading">
            <h3>{group.title}</h3>
          </div>
          <div className={`kd-feature-grid ${group.tools.length === 2 ? 'two' : ''}`}>
            {group.tools.map((tool) => (
              <button key={tool.label} type="button" className="kd-feature-card" onClick={tool.open}>
                {!isPro && (
                  <span className={`kd-card-corner-badge ${tool.isFree ? 'free' : 'pro'}`}>
                    {tool.isFree ? 'GRATIS' : 'PRO'}
                  </span>
                )}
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
      ))}
    </div>
  );
}
