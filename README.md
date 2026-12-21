# CamScan Lite

Aplikasi **scanner dokumen & OCR** ringan bergaya **CamScanner** yang berjalan **100% di browser** (tanpa server, tanpa API key, privasi terjaga). Fokus hanya pada fungsi utama yang paling sering dipakai.

## Fitur Utama

- **Tampilan & Alur Khas CamScanner**:
  - **Beranda**: 4 pintasan cepat (*Smart Scan*, *Import Foto*, *Foto ke Teks*, *Coba Demo*), pencarian dokumen, riwayat lokal, dan tombol kamera melayang (*FAB*).
  - **Layar Crop Gelap**: Auto-crop 4 sudut tepi kertas (*perspective homography warp*), putar kiri/kanan, dan tombol *Auto/Penuh*.
  - **Studio Dokumen**: 5 filter khas CamScanner (**Asli**, **Cerahkan**, **Magic Color**, **Abu-abu**, **Hitam Putih**) + dukungan multi-halaman.
- **Edit PDF Langsung**: Tambah **Teks**, **Whiteout** (tutup teks lama), **Stabilo**, dan **TTD / Tanda Tangan** di atas hasil scan.
- **OCR Multi-Bahasa**: Ekstrak tulisan dari gambar (Indonesia + Inggris, Jepang, Arab), rapikan teks, salin 1 klik, atau jadikan **PDF Teks Editable**.
- **Ekspor Lengkap**:
  - **PDF Scan Multi-Halaman** (termasuk anotasi asli + lapisan teks OCR *searchable*)
  - **PDF Teks Editable** (teks vektor murni untuk diedit ulang di Word / Google Docs / PDF Editor)
  - **JPG Jernih** resolusi tinggi

## Menjalankan Lokal

```bash
npm install
npm run dev
```

Build produksi:

```bash
npm run build
```
