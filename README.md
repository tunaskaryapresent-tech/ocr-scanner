# ScanRingan OCR

Aplikasi **scanner OCR (Optical Character Recognition)** ringan berbasis browser. Semua proses pembacaan teks berjalan **100% lokal di perangkat pengguna** menggunakan **Tesseract.js (WebAssembly)** — tanpa backend, tanpa API key, gratis di-deploy ke **Vercel**, dan siap dikelola via **GitHub**.

## Fitur Utama

- **3 Cara Input Cepat**:
  - Drag & drop / pilih gambar (`JPG`, `PNG`, `WebP`, `BMP`)
  - **Kamera langsung** (mendukung kamera belakang HP + bingkai pemandu dokumen)
  - **Paste dari Clipboard (`Ctrl + V`)** langsung untuk screenshot
  - Tombol **Coba Contoh** untuk tes OCR instan tanpa menyiapkan gambar
- **Pre-processing Gambar Ringan (Canvas 2D)**:
  - Filter **Dokumen B&W** (Otsu auto-thresholding untuk struk & kertas cetak)
  - Filter **Abu-abu**, **Asli**, dan **Invert** (teks terang di latar gelap)
  - Pengaturan **Kontras**, **Rotasi 90°**, dan **Crop Area** interaktif
- **Multi-Bahasa OCR**:
  - Indonesia + Inggris (`ind+eng`), Indonesia (`ind`), Inggris (`eng`), Jepang (`jpn`), dan Arab (`ara`)
  - Lazy-load engine OCR sehingga halaman terbuka super cepat
- **Pengelolaan Hasil**:
  - Edit langsung, **Rapikan Teks** otomatis, **Salin 1 klik**, dan unduh `.TXT` / `.MD` / `.JSON`
  - **Riwayat Scan Lokal** (tersimpan di `localStorage`, dilengkapi pencarian)
  - Mode **Terang & Gelap** responsif untuk desktop dan mobile

## Menjalankan Secara Lokal

```bash
npm install
npm run dev
```

Build produksi:

```bash
npm run build
npm run preview
```

## Push ke GitHub

```bash
git init
git add .
git commit -m "feat: initial ScanRingan OCR scanner app"
git branch -M main
git remote add origin https://github.com/<username>/<nama-repo>.git
git push -u origin main
```

Repositori sudah menyertakan workflow GitHub Actions (`.github/workflows/ci.yml`) yang otomatis menjalankan typecheck & build pada setiap push/PR ke `main`.

## Deploy ke Vercel

### Cara 1 — Import dari GitHub (Paling Mudah)
1. Push proyek ini ke repositori GitHub Anda.
2. Buka [vercel.com/new](https://vercel.com/new) dan pilih repositori tersebut.
3. Vercel otomatis mendeteksi konfigurasi **Vite** (`vercel.json` sudah tersedia).
4. Klik **Deploy**.

### Cara 2 — Lewat Vercel CLI
```bash
npx vercel
```
Untuk deploy langsung ke production:
```bash
npx vercel --prod
```

> **Catatan Kamera:** Akses kamera di browser memerlukan konteks aman (`https://` atau `localhost`). Setelah di-deploy ke Vercel, HTTPS otomatis aktif sehingga fitur kamera langsung bekerja di HP maupun laptop.
