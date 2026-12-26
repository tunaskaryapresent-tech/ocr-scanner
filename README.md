# KlikDo — Scan. Save. Organize.

Aplikasi **scanner dokumen & OCR** ringan berbasis browser dengan antarmuka **KlikDo** (tema biru elektrik bersih) yang berjalan **100% lokal di perangkat Anda** (tanpa server, tanpa API key, privasi terjaga).

## Fitur Utama

- **Logo Aperture/Viewfinder Modern** (tanpa ikon dokumen) + **Splash Screen**, **Beranda**, **Dokumen Saya**, **KlikDo Pintar**, dan **Pengaturan** dengan navigasi 4 tab di HP & sidebar di Desktop.
- **Kamera Deteksi Objek *Real-Time***:
  - Mode **Dokumen**, **Kartu ID** (e-KTP/SIM), dan **Banyak Hal** (foto banyak halaman beruntun lalu ketuk *Selesai*).
  - Bingkai otomatis mengunci tepi kertas & e-KTP secara langsung di kamera sebelum jepret.
- **Auto-Crop Otomatis & 5 Mode Filter Bersih**:
  - Memotong & meluruskan tepi kertas, e-KTP, SIM, dan kartu secara otomatis tanpa layar crop manual.
  - 5 pratinjau filter langsung: **Tanpa Filter**, **Putih Bersih** (kertas `#FFFFFF` bebas bayangan & warna KTP tetap alami), **Cerahkan**, **Abu-abu**, dan **Hitam Putih** (anti-gerigi).
- **Edit PDF Visual, OCR & Konverter PDF → Word / Excel**:
  - Tambah **Teks**, **Whiteout**, **Stabilo**, dan **TTD** di atas hasil scan.
  - Ekstrak teks OCR (`Indonesia + Inggris`, Jepang, Arab) dan simpan ke **PDF**, **JPG Jernih**, **Word (`.docx`)**, atau **Excel (`.xlsx`)**.
  - Unggah file `.pdf` digital maupun hasil scan untuk langsung dikonversi ke **Word (`.docx`)** & **Excel (`.xlsx`)**.
- **Alat QR gratis**: pindai kode QR lewat kamera atau galeri, dan buat kode QR untuk tautan, WhatsApp, WiFi, atau teks. Semuanya diproses di perangkat.

## Menjalankan Lokal

```bash
npm install
npm run dev
```

Build produksi:

```bash
npm run build
```
