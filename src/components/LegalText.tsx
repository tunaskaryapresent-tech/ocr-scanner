import { BookOpen, FileCheck, ShieldCheck } from 'lucide-react';
import { FREE_MONTHLY_LIMIT, PAYMENT_CONFIG, formatRupiah } from '../utils/licenseManager';
import {
  COMMISSION_FREQUENCY,
  COMMISSION_PERCENT,
  MINIMUM_PAYOUT,
  REFERRAL_DAYS,
  REFERRAL_NEW_ACCOUNT_DAYS,
} from '../utils/referral';
import { MAX_HISTORY_ITEMS } from '../utils/storage';

const LEGAL_LAST_UPDATED = '1 Januari 2027';

export type LegalKind = 'privacy' | 'terms' | 'guide';

/** Public addresses, also entered on Google's Branding page. Keep them working. */
export const LEGAL_PATHS = { privacy: '/privasi', terms: '/syarat' } as const;

export const LEGAL_META = {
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
};

/** The texts themselves, shown in the app's sheet and on the public pages */
export function LegalText({ kind }: { kind: LegalKind }) {
  return (
    <div className="kd-legal-body">
      {kind === 'privacy' && (
        <>
          <p>
            <strong>1. Dokumen Tetap di Perangkat:</strong> Foto dokumen, auto-crop, filter,
            OCR, serta pembuatan PDF/Word/Excel diproses di perangkat Anda. KlikDo{' '}
            <strong>tidak mengunggah</strong> foto, isi dokumen, atau teks OCR Anda ke server
            KlikDo. Salinan dokumen keluar dari perangkat hanya jika Anda membagikannya,
            mengirimnya ke perangkat Anda sendiri, atau menghubungkan Backup Google Drive (poin
            3). Kirim ke Perangkat mengirim file langsung antar perangkat dengan akun yang sama,
            terenkripsi. Server hanya meneruskan nama perangkat dan data sambungan, tanpa isi
            file.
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
            <strong>3. Backup Google Drive (opsional):</strong> Jika Anda menghubungkannya, foto
            halaman, suntingan, dan teks OCR dikirim langsung dari perangkat ke folder KlikDo
            Backup di Google Drive Anda sendiri. KlikDo hanya bisa membuka file yang dibuatnya,
            bukan file lain di Drive Anda. Kunci akses Drive disimpan di perangkat dan hanya
            diteruskan lewat server KlikDo untuk memperbarui izin, tanpa disimpan di server.
            Data Drive hanya dipakai untuk backup dan pemulihan. Anda bisa memutuskannya di
            Pengaturan, atau mencabut izinnya di akun Google Anda.
          </p>
          <p>
            <strong>4. Data Akun Google:</strong> Mode tamu tidak membuat akun. Jika Anda masuk
            dengan Google, server KlikDo (database Supabase di Singapura) menyimpan nama, email,
            foto profil, paket dan masa aktif Pro, jumlah ekspor bulanan, model perangkat, serta
            waktu daftar dan terakhir aktif. Data ini dipakai untuk mengelola akun dan paket Pro,
            dan dapat dilihat oleh admin KlikDo. Jika Anda memakai Affiliate KlikDo, server juga
            menyimpan kode ajakan, akun yang mengajak dan diajak, waktunya, serta ID perangkat
            (KD-XXXXXX) untuk mencegah penyalahgunaan, komisi yang didapat, serta nomor dan nama
            pemilik rekening atau e-wallet yang Anda isi untuk pencairan. Untuk paket Pro Windows, server menyimpan ID
            perangkat komputer yang memakai Scan dari Mesin dan waktu terakhir dipakai. Pengajak hanya melihat jumlah teman,
            bukan nama atau email mereka.
          </p>
          <p>
            <strong>5. Data Pembayaran:</strong> KlikDo menyimpan nomor pesanan, email, paket,
            nominal, status, dan waktu. KlikDo juga menyimpan nama
            pengirim dan foto bukti transfer yang Anda unggah. Foto ini hanya dapat dibuka admin
            KlikDo untuk memeriksa pembayaran.
          </p>
          <p>
            <strong>6. Layanan Pihak Ketiga:</strong> KlikDo memakai Vercel (hosting), Supabase
            dan Google (akun, bukti transfer, dan backup Drive), Resend (email pemberitahuan
            pembayaran ke admin), Google Fonts, serta jsDelivr (unduhan
            komponen OCR). Kirim ke Perangkat juga memakai server penghubung (STUN) Cloudflare dan
            Google. Layanan ini dapat menerima data teknis seperti alamat IP. Di APK
            Android, Google ML Kit memproses gambar di perangkat, tetapi mengirim data
            diagnostik ke Google, seperti model perangkat, versi aplikasi, dan performa, tanpa
            isi dokumen.
          </p>
          <p>
            <strong>7. Izin Kamera & Notifikasi:</strong> Kamera dipakai untuk memindai dokumen
            dan kode QR.
            Notifikasi bersifat opsional, untuk info scan, ekspor, dan kuota. APK Android meminta
            kedua izin saat pertama dibuka, sedangkan versi web memintanya saat fitur dipakai.
            KlikDo untuk Windows memakai mesin scanner saat Anda menekan Mulai Scan. Jika Anda
            menyalakan Folder Otomatis, file baru di folder pilihan Anda ikut dibuka. Semuanya
            diproses di komputer Anda.
          </p>
          <p>
            <strong>8. Hapus Akun:</strong> Untuk meminta penghapusan akun, hubungi kami lewat
            Hubungi Bantuan KlikDo di menu Pengaturan. Penghapusan akun juga menghapus profil,
            sisa masa aktif Pro, riwayat transaksi, dan foto bukti transfer dari database KlikDo.
            Backup di Google Drive tetap milik Anda dan dapat Anda hapus di Drive.
          </p>
          <p>
            <strong>9. Laporan Error:</strong> Jika aplikasi mengalami kesalahan, pesan kesalahan
            teknis, jenis perangkat, dan halaman yang dibuka dikirim ke server KlikDo untuk
            perbaikan. Laporan ini tidak memuat isi dokumen dan tidak ditautkan ke akun Anda, serta
            terhapus setelah 30 hari jika kesalahannya tidak terulang.
          </p>
          <p>
            <strong>10. Kuota Gratis:</strong> Agar kuota gratis tidak didapat ulang dengan memasang
            KlikDo lagi, server menyimpan jumlah ekspor bulanan bersama sidik acak (hash) ID perangkat
            dan alamat IP, serta model perangkat. ID perangkat dan alamat IP aslinya tidak disimpan di
            catatan ini. Data ini terhapus setelah sekitar tiga bulan.
          </p>
          <p>Terakhir diperbarui: {LEGAL_LAST_UPDATED}</p>
        </>
      )}

      {kind === 'terms' && (
        <>
          <p>
            <strong>1. KlikDo Gratis:</strong> Dapat dipakai tanpa login, termasuk alat Gabung
            PDF dan Foto ke PDF. Setiap perangkat mendapat {FREE_MONTHLY_LIMIT} ekspor dokumen
            per bulan dengan kualitas HD tanpa watermark. Memasang ulang atau menggandakan aplikasi
            tidak menambah kuota. Setelah kuota habis, hasil scan tetap
            bisa disimpan sebagai PDF/JPG, tetapi diberi watermark KlikDo dan kualitasnya
            diturunkan. Kuota dihitung ulang setiap awal bulan.
          </p>
          <p>
            <strong>2. KlikDo Pro:</strong> Paket Bulanan{' '}
            {formatRupiah(PAYMENT_CONFIG.monthlyPrice)} berlaku {PAYMENT_CONFIG.monthlyDays} hari
            dan paket Tahunan {formatRupiah(PAYMENT_CONFIG.yearlyPrice)} berlaku{' '}
            {PAYMENT_CONFIG.yearlyDays} hari. Pro membuka ekspor HD tanpa batas dan tanpa
            watermark, ekspor Word/Excel, Hapus Coretan, serta semua alat PDF. Paket Pro Windows{' '}
            {formatRupiah(PAYMENT_CONFIG.windowsMonthlyPrice)} per {PAYMENT_CONFIG.monthlyDays}{' '}
            hari atau {formatRupiah(PAYMENT_CONFIG.windowsYearlyPrice)} per{' '}
            {PAYMENT_CONFIG.yearlyDays} hari berisi semua fitur Pro, ditambah Scan dari Mesin dan
            Folder Otomatis di KlikDo untuk Windows. Scan dari mesin dapat dipakai di{' '}
            {PAYMENT_CONFIG.windowsMaxComputers} komputer per akun, dan komputer lama dapat
            dilepas untuk diganti. Jika Anda membelinya saat Pro masih aktif, sisa masa Pro tetap
            ditambahkan.
          </p>
          <p>
            <strong>3. Pembayaran & Aktivasi:</strong> Pro memerlukan login Google dan dibayar
            lewat transfer ke rekening atau e-wallet yang tampil di halaman Upgrade. Unggah bukti
            transfer di aplikasi, lalu Pro aktif setelah admin memastikan uangnya masuk. Biaya tambahan, jika ada, ditampilkan sebelum
            Anda memesan. Pro berlaku di akun tersebut, baik di web maupun APK Android. Jika Pro belum aktif setelah Anda
            membayar, hubungi Bantuan KlikDo.
          </p>
          <p>
            <strong>4. Masa Aktif:</strong> Tidak ada perpanjangan atau tagihan otomatis. Jika
            Anda memperpanjang sebelum Pro berakhir, masa aktif baru ditambahkan ke sisa yang
            ada. Setelah berakhir, akun kembali ke KlikDo Gratis.
          </p>
          <p>
            <strong>5. Penyimpanan Dokumen:</strong> Dokumen Saya tersimpan di perangkat ini,
            tanpa cadangan di server KlikDo. Tanpa Backup Google Drive, dokumen hilang jika aplikasi dihapus, atau jika data
            situs dihapus oleh Anda atau browser. Jika Pro berakhir, backup baru berhenti, tetapi
            dokumen yang sudah ada di Drive tetap bisa dipulihkan. Unduh PDF untuk dokumen penting.
          </p>
          <p>
            <strong>6. Tanggung Jawab Pengguna:</strong> Pengguna bertanggung jawab penuh atas
            isi dokumen yang dipindai dan disunting menggunakan aplikasi KlikDo.
          </p>
          <p>
            <strong>7. Affiliate KlikDo:</strong> Akun baru yang memakai kode ajakan dalam{' '}
            {REFERRAL_NEW_ACCOUNT_DAYS} hari sejak daftar mendapat Pro {REFERRAL_DAYS} hari.
            Hari Pro ini tidak termasuk Scan dari Mesin. Pengajak mendapat komisi {COMMISSION_PERCENT}% dari harga paket{' '}
            {COMMISSION_FREQUENCY} dan pembayarannya terkonfirmasi. Komisi hanya untuk teman yang
            diajak langsung. Saldo mulai {formatRupiah(MINIMUM_PAYOUT)} dapat dicairkan ke
            rekening bank atau e-wallet yang Anda isi, dan ditransfer manual oleh admin. Satu
            akun dan satu perangkat hanya bisa diajak sekali. Komisi dapat dibatalkan jika
            pembayaran dikembalikan atau didapat dengan akun palsu.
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
            <strong>Dokumen Bersih</strong> atau <strong>Warna Cerah</strong> sebelum menekan{' '}
            <strong>OCR</strong> agar teks, kop surat, garis, dan tabel terbaca maksimal.
          </p>
        </>
      )}
    </div>
  );
}
