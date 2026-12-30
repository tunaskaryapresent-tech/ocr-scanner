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
  Stamp,
  SquareUserRound,
  type LucideIcon,
} from 'lucide-react';
import type { SmartPdfToolType } from '../SmartPdfToolsModal';

export interface DesktopTaskActions {
  onOpenPdfConverter: () => void;
  onOpenSmartTool: (tool: SmartPdfToolType) => void;
  onOpenIdCard: () => void;
  onOpenPassPhoto: () => void;
  onOpenQrScanner: () => void;
  onOpenQrMaker: () => void;
}

export interface DesktopTask {
  id: string;
  label: string;
  detail: string;
  icon: LucideIcon;
  isPro?: boolean;
  run: (actions: DesktopTaskActions) => void;
}

const smart = (tool: SmartPdfToolType) => (a: DesktopTaskActions) => a.onOpenSmartTool(tool);

export const TASK_GROUPS: { title: string; tasks: DesktopTask[] }[] = [
  {
    title: 'Konversi',
    tasks: [
      {
        id: 'office',
        label: 'PDF ke Word & Excel',
        detail: 'Teks dan tabel bisa diedit',
        icon: FileSpreadsheet,
        isPro: true,
        run: (a) => a.onOpenPdfConverter(),
      },
      {
        id: 'img2pdf',
        label: 'Gambar ke PDF',
        detail: 'Banyak gambar jadi satu PDF',
        icon: Images,
        run: smart('img2pdf'),
      },
      {
        id: 'pdf2jpg',
        label: 'PDF ke JPG',
        detail: 'Setiap halaman jadi gambar',
        icon: FileImage,
        isPro: true,
        run: smart('pdf2jpg'),
      },
      {
        id: 'idcard',
        label: 'KTP ke A4',
        detail: 'Ukuran asli, siap cetak',
        icon: IdCard,
        isPro: true,
        run: (a) => a.onOpenIdCard(),
      },
      {
        id: 'passphoto',
        label: 'Pas Foto',
        detail: 'Latar merah atau biru, siap cetak',
        icon: SquareUserRound,
        isPro: true,
        run: (a) => a.onOpenPassPhoto(),
      },
    ],
  },
  {
    title: 'Atur PDF',
    tasks: [
      {
        id: 'merge',
        label: 'Gabung PDF',
        detail: 'Satukan beberapa file',
        icon: FilePlus2,
        run: smart('merge'),
      },
      {
        id: 'split',
        label: 'Pisah PDF',
        detail: 'Ambil halaman tertentu',
        icon: Scissors,
        isPro: true,
        run: smart('split'),
      },
      {
        id: 'organize',
        label: 'Putar & hapus halaman',
        detail: 'Rapikan isi PDF',
        icon: RotateCw,
        isPro: true,
        run: smart('organize'),
      },
      {
        id: 'compress',
        label: 'Kompres PDF',
        detail: 'Perkecil ke ukuran tertentu',
        icon: Minimize2,
        isPro: true,
        run: smart('compress'),
      },
    ],
  },
  {
    title: 'Lindungi',
    tasks: [
      {
        id: 'protect',
        label: 'Kunci PDF',
        detail: 'Buka dengan password',
        icon: Lock,
        isPro: true,
        run: smart('protect'),
      },
      {
        id: 'watermark',
        label: 'Watermark PDF',
        detail: 'Tulisan di setiap halaman',
        icon: Stamp,
        isPro: true,
        run: smart('watermark'),
      },
    ],
  },
  {
    title: 'QR',
    tasks: [
      {
        id: 'qr-scan',
        label: 'Pindai QR',
        detail: 'Dari kamera atau gambar',
        icon: ScanQrCode,
        run: (a) => a.onOpenQrScanner(),
      },
      {
        id: 'qr-make',
        label: 'Buat QR',
        detail: 'Tautan, WiFi, WhatsApp',
        icon: QrCode,
        run: (a) => a.onOpenQrMaker(),
      },
    ],
  },
];

const START_TASKS = ['office', 'img2pdf', 'pdf2jpg', 'idcard', 'merge', 'split', 'compress'];

/** The most used ones, for the start screen */
export const startTasks: DesktopTask[] = TASK_GROUPS.flatMap((g) => g.tasks).filter((t) =>
  START_TASKS.includes(t.id),
);
