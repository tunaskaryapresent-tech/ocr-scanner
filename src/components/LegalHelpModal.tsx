import { BookOpen, FileCheck, ShieldCheck, X } from 'lucide-react';
import { FREE_MONTHLY_LIMIT, PAYMENT_CONFIG, formatRupiah } from '../utils/licenseManager';
import { MAX_HISTORY_ITEMS } from '../utils/storage';

const LEGAL_LAST_UPDATED = '24 Desember 2026';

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
      subtitle: 'Dokumen diproses di perangkat, data akun di server',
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
                <strong>1. Dokumen Tetap di Perangkat:</strong> Foto dokumen, auto-crop, filter,
                OCR, serta pembuatan PDF/Word/Excel diproses di perangkat Anda. KlikDo{' '}
                <strong>tidak mengunggah</strong> foto, isi dokumen, atau teks OCR Anda ke server,
                dan dokumen tidak disinkronkan antarperangkat.
              </p>
              <p>
                <strong>2. Data di Perangkat:</strong> Dokumen hasil scan (foto halaman, suntingan,
                dan teks OCR) disimpan otomatis di Dokumen Saya pada browser/HP Anda. Perangkat juga
                menyimpan maksimal{' '}
                {MAX_HISTORY_ITEMS} riwayat OCR terakhir (nama, teks, dan gambar kecil), tanda
                tangan yang Anda simpan, ID perangkat acak (KD-XXXXXX), hitungan kuota bulanan,
                status Pro, sesi login, serta pilihan tema dan notifikasi. Dokumen dan riwayat OCR
                dapat dihapus di menu File atau Pengaturan. Data lainnya terhapus jika Anda menghapus data situs atau
                aplikasi.
              </p>
              <p>
                <strong>3. Data Akun Google:</strong> Mode tamu tidak membuat akun. Jika Anda masuk
                dengan Google, server KlikDo (database Supabase di Singapura) menyimpan nama, email,
                foto profil, paket dan masa aktif Pro, jumlah ekspor bulanan, model perangkat, serta
                waktu daftar dan terakhir aktif. Data ini dipakai untuk mengelola akun dan paket Pro,
                dan dapat dilihat oleh admin KlikDo.
              </p>
              <p>
                <strong>4. Data Pembayaran:</strong> Saat Anda membuat QRIS, nama, email, dan detail
                pesanan dikirim ke Midtrans. KlikDo menyimpan nomor pesanan, email, paket, nominal,
                status, waktu, dan data transaksi yang dikirim balik oleh Midtrans.
              </p>
              <p>
                <strong>5. Layanan Pihak Ketiga:</strong> KlikDo memakai Vercel (hosting), Supabase
                dan Google (akun), Midtrans (pembayaran), Google Fonts, serta jsDelivr (unduhan
                komponen OCR). Layanan ini dapat menerima data teknis seperti alamat IP. Di APK
                Android, Google ML Kit memproses gambar di perangkat, tetapi mengirim data
                diagnostik ke Google, seperti model perangkat, versi aplikasi, dan performa, tanpa
                isi dokumen.
              </p>
              <p>
                <strong>6. Izin Kamera & Notifikasi:</strong> Kamera dipakai untuk memindai dokumen.
                Notifikasi bersifat opsional, untuk info scan, ekspor, dan kuota. APK Android meminta
                kedua izin saat pertama dibuka, sedangkan versi web memintanya saat fitur dipakai.
              </p>
              <p>
                <strong>7. Hapus Akun:</strong> Untuk meminta penghapusan akun, hubungi kami lewat
                Hubungi Bantuan KlikDo di menu Pengaturan. Penghapusan akun juga menghapus profil,
                sisa masa aktif Pro, dan riwayat transaksi dari database KlikDo.
              </p>
              <p>Terakhir diperbarui: {LEGAL_LAST_UPDATED}</p>
            </>
          )}

          {kind === 'terms' && (
            <>
              <p>
                <strong>1. KlikDo Gratis:</strong> Dapat dipakai tanpa login, termasuk alat Gabung
                PDF dan Foto ke PDF. Setiap perangkat mendapat {FREE_MONTHLY_LIMIT} ekspor dokumen
                per bulan dengan kualitas HD tanpa watermark. Setelah kuota habis, hasil scan tetap
                bisa disimpan sebagai PDF/JPG, tetapi diberi watermark KlikDo dan kualitasnya
                diturunkan. Kuota dihitung ulang setiap awal bulan.
              </p>
              <p>
                <strong>2. KlikDo Pro:</strong> Paket Bulanan{' '}
                {formatRupiah(PAYMENT_CONFIG.monthlyPrice)} berlaku {PAYMENT_CONFIG.monthlyDays} hari
                dan paket Tahunan {formatRupiah(PAYMENT_CONFIG.yearlyPrice)} berlaku{' '}
                {PAYMENT_CONFIG.yearlyDays} hari. Pro membuka ekspor HD tanpa batas dan tanpa
                watermark, ekspor Word/Excel, Hapus Coretan, serta semua alat PDF.
              </p>
              <p>
                <strong>3. Pembayaran & Aktivasi:</strong> Pro memerlukan login Google dan dibayar
                dengan QRIS melalui Midtrans. Setelah pembayaran terkonfirmasi, Pro aktif otomatis di
                akun tersebut, baik di web maupun APK Android. Jika Pro belum aktif setelah Anda
                membayar, hubungi Bantuan KlikDo.
              </p>
              <p>
                <strong>4. Masa Aktif:</strong> Tidak ada perpanjangan atau tagihan otomatis. Jika
                Anda memperpanjang sebelum Pro berakhir, masa aktif baru ditambahkan ke sisa yang
                ada. Setelah berakhir, akun kembali ke KlikDo Gratis.
              </p>
              <p>
                <strong>5. Penyimpanan Dokumen:</strong> Dokumen Saya hanya tersimpan di perangkat ini,
                tanpa cadangan di server KlikDo. Dokumen hilang jika aplikasi dihapus, atau jika data
                situs dihapus oleh Anda atau browser. Unduh PDF untuk dokumen penting.
              </p>
              <p>
                <strong>6. Tanggung Jawab Pengguna:</strong> Pengguna bertanggung jawab penuh atas
                isi dokumen yang dipindai dan disunting menggunakan aplikasi KlikDo.
              </p>
              <p>Terakhir diperbarui: {LEGAL_LAST_UPDATED}</p>
            </>
          )}

          {kind === 'guide' && (
            <>
              <p>
                <strong>1. Foto Dokumen Jernih:</strong> Letakkan kertas di permukaan kontras
                (meja kayu/gelap) dengan cahaya cukup. Setelah dijepret, KlikDo otomatis meluruskan
                tepi kertas.
              </p>
              <p>
                <strong>2. Edit Crop Manual:</strong> Jika ingin merapikan sudut kertas sendiri,
                tekan tombol <strong>Crop</strong> di layar Edit lalu geser 4 titik biru di sudut
                dokumen.
              </p>
              <p>
                <strong>3. Ekstrak Teks (OCR) & Word/PDF Rapi:</strong> Gunakan filter{' '}
                <strong>Document Clear</strong> atau <strong>Magic Color</strong> sebelum menekan{' '}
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
