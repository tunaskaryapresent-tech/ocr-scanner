# CamScan Lite

Aplikasi **scanner dokumen & OCR** modern dan ringan bergaya **CamScanner Pro** yang berjalan **100% di browser** (tanpa server, tanpa API key, privasi terjaga). Adaptif penuh untuk **Desktop** (Sidebar + Studio Inspector) maupun **HP** (tampilan CamScanner native).

## Fitur Utama

- **Tampilan Adaptif Desktop & Mobile**:
  - **Desktop**: Sidebar navigasi kiri, Hero Scan Banner, galeri kartu dokumen visual, kanvas kertas dot-grid dengan **Zoom (`75%–150%`)**, tombol **Bandingkan Asli**, dan panel Inspector kanan.
  - **Mobile**: Beranda CamScanner bersih, 4 pintasan utama, tombol kamera melayang (FAB), strip pratinjau filter visual, dan dock bawah 5 aksi.
- **Kamera Mode Tunggal & Banyak Halaman (Batch Mode)**:
  - Jepret banyak halaman beruntun tanpa keluar kamera, pratinjau tumpukan foto, hapus foto buram, lalu ketuk **Selesai** untuk memproses semua halaman sekaligus.
- **Auto-Crop Otomatis & 5 Mode Filter Bersih**:
  - Deteksi tepi kertas **100% otomatis** (*convex hull* + *4-point homography warp*) tanpa layar crop manual, dengan tombol 1-ketuk *Auto-Crop / Foto Penuh* & *Putar 90°*.
  - 5 pratinjau filter visual langsung: **Tanpa Filter** (foto asli utuh), **Putih Bersih** (hapus bayangan & kekuningan menjadi latar putih `#FFFFFF` bersih bebas halo), **Cerahkan**, **Abu-abu**, dan **Hitam Putih** (anti-gerigi).
- **Edit PDF Visual & OCR Multi-Bahasa**:
  - Tambah **Teks**, **Whiteout**, **Stabilo**, dan **TTD** langsung di atas kertas.
  - OCR (`Indonesia + Inggris`, Jepang, Arab) dengan edit & salin 1 klik.
- **Ekspor & Konverter Lengkap**:
  - **PDF Scan Multi-Halaman** (termasuk anotasi asli + lapisan teks OCR *searchable*)
  - **PDF Teks Editable**, **JPG Jernih**, **Word (`.docx`)**, dan **Excel (`.xlsx`)**
  - **Konverter PDF → Word & Excel**: unggah file `.pdf` digital maupun hasil scan (otomatis OCR) dengan pratinjau teks Word & tabel Excel sebelum diunduh.

## Menjalankan Lokal

```bash
npm install
npm run dev
```

Build produksi:

```bash
npm run build
```
