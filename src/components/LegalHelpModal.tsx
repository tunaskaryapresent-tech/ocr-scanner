import { BookOpen, FileCheck, ShieldCheck, X } from 'lucide-react';

export type LegalDocKind = 'privacy' | 'terms' | 'guide' | null;

interface LegalHelpModalProps {
  kind: LegalDocKind;
  onClose: () => void;
}

export function LegalHelpModal({ kind, onClose }: LegalHelpModalProps) {
  if (!kind) return null;

  const meta = {
    privacy: {
      title: 'Kebijakan Privasi KlikDo',
      subtitle: '100% diproses lokal di perangkat Anda',
      icon: ShieldCheck,
    },
    terms: {
      title: 'Syarat & Ketentuan',
      subtitle: 'Penggunaan layanan KlikDo Gratis & Pro',
      icon: FileCheck,
    },
    guide: {
      title: 'Panduan Singkat KlikDo',
      subtitle: 'Tips hasil scan sejajar, putih bersih & OCR akurat',
      icon: BookOpen,
    },
  }[kind];

  const Icon = meta.icon;

  return (
    <div className="cs-sheet-backdrop" role="dialog" aria-modal="true" aria-label={meta.title}>
      <div className="cs-sheet kd-pro-modal">
        <div className="cs-sheet-handle" aria-hidden="true" />

        <div className="kd-pro-modal-top">
          <div className="kd-pro-modal-title">
            <span className="kd-pro-icon-badge">
              <Icon size={19} />
            </span>
            <div>
              <h3>{meta.title}</h3>
              <p>{meta.subtitle}</p>
            </div>
          </div>
          <button type="button" className="cs-icon-btn" onClick={onClose} aria-label="Tutup">
            <X size={18} />
          </button>
        </div>

        <div className="kd-legal-body">
          {kind === 'privacy' && (
            <>
              <p>
                <strong>1. Privasi Dokumen 100% Lokal:</strong> Seluruh foto dokumen, proses
                auto-crop, filter AI Bersih, OCR teks, serta konversi PDF/Word/Excel berjalan
                sepenuhnya di perangkat Anda. KlikDo <strong>tidak pernah mengunggah</strong>{' '}
                dokumen atau foto Anda ke server eksternal mana pun.
              </p>
              <p>
                <strong>2. Penyimpanan Perangkat:</strong> Riwayat teks OCR, ID perangkat acak
                (`KD-XXXXXX`), preferensi filter, dan kode lisensi hanya disimpan di penyimpanan
                lokal browser/HP Anda dan dapat dihapus kapan saja melalui menu Pengaturan.
              </p>
              <p>
                <strong>3. Izin Kamera & Notifikasi:</strong> Izin kamera hanya digunakan saat Anda
                menekan tombol Scan. Izin notifikasi bersifat opsional untuk memberi info selesai
                scan/ekspor.
              </p>
            </>
          )}

          {kind === 'terms' && (
            <>
              <p>
                <strong>1. KlikDo Gratis:</strong> Bebas dipakai hingga 20 dokumen/bulan kualitas
                HD tanpa watermark serta alat Gabung PDF. Melewati 20 dokumen/bulan, hasil ekspor
                tetap dapat digunakan dengan watermark KlikDo Free & kualitas standar.
              </p>
              <p>
                <strong>2. Trial Pro 3 Hari & KlikDo Pro:</strong> Setiap perangkat berhak atas
                masa uji coba Pro 3 hari (1 kali). Paket Pro Bulanan berlaku 30 hari dan Pro
                Selamanya berlaku permanen pada perangkat terdaftar sesuai kode aktivasi resmi.
              </p>
              <p>
                <strong>3. Tanggung Jawab Pengguna:</strong> Pengguna bertanggung jawab penuh atas
                isi dokumen yang dipindai dan disunting menggunakan aplikasi KlikDo.
              </p>
            </>
          )}

          {kind === 'guide' && (
            <>
              <p>
                <strong>1. Foto Dokumen Jernih:</strong> Letakkan kertas di permukaan kontras
                (meja kayu/gelap) dengan cahaya cukup. Setelah dijepret, KlikDo otomatis meluruskan
                tepi kertas dan menerapkan filter <strong>AI Bersih</strong>.
              </p>
              <p>
                <strong>2. Edit Crop Manual:</strong> Jika ingin merapikan sudut kertas sendiri,
                tekan tombol <strong>Crop</strong> di layar Edit lalu geser 4 titik biru di sudut
                dokumen.
              </p>
              <p>
                <strong>3. Ekstrak Teks (OCR) & Word/PDF Rapi:</strong> Gunakan filter{' '}
                <strong>AI Bersih</strong> atau <strong>Putih Bersih</strong> sebelum menekan{' '}
                <strong>OCR</strong> agar teks, kop surat, garis, dan tabel terbaca maksimal.
              </p>
            </>
          )}
        </div>

        <button type="button" className="kd-save-primary-btn" onClick={onClose}>
          Mengerti
        </button>
      </div>
    </div>
  );
}
