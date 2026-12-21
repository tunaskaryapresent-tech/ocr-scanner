# ScanRingan Studio

Aplikasi **scanner dokumen & OCR** modern dan ringan berbasis browser. Semua pemrosesan berjalan **100% lokal di perangkat pengguna** — foto kertas otomatis di-crop lurus, dijernihkan bebas bayangan, dapat diedit secara visual, dan diekspor menjadi **JPG jernih** maupun **PDF yang bisa diedit**.

## Fitur Utama

- **Auto-Crop Kertas & Perspektif Lurus (Pure Canvas CV)**:
  - Mendeteksi 4 sudut tepi kertas secara otomatis saat memotret atau mengunggah foto dokumen
  - Transformasi perspektif 4 titik (*homography warp*) untuk meluruskan dokumen miring
  - Editor 4 sudut interaktif (*drag handle* ramah sentuh & mouse) untuk penyesuaian halus
- **Penjernihan Dokumen Otomatis (Magic Clear)**:
  - Menghapus bayangan pencahayaan tidak merata agar latar kertas putih bersih sambil mempertahankan tinta & stempel warna
  - Filter **Jernih Otomatis**, **Hitam Putih**, **Warna Cerah**, **Asli**, dan **Invert**, plus kontrol **Kontras** & **Ketajaman**
- **Editor Visual & Ekspor JPG + PDF Editable**:
  - **Unduh JPG Jernih** resolusi tinggi (per halaman)
  - **Editor PDF Visual langsung di atas dokumen**: tambah teks baru, **Whiteout** (tutup teks lama), **Stabilo**, dan **Tanda Tangan (TTD)**
  - **Unduh PDF Scan Multi-Halaman**: elemen editan tersimpan sebagai objek PDF asli + opsi lapisan teks OCR (*searchable PDF*)
  - **Unduh PDF Teks Murni (Editable Penuh)**: dokumen A4/Letter berisi teks vektor asli hasil OCR yang langsung bisa diedit ulang di Microsoft Word, Google Docs, atau PDF Editor
- **OCR Multi-Bahasa (`tesseract.js`)**:
  - Indonesia + Inggris (`ind+eng`), Indonesia (`ind`), Inggris (`eng`), Jepang (`jpn`), dan Arab (`ara`)
  - Lazy-load untuk `tesseract.js` dan `pdf-lib` agar loading awal tetap sangat ringan

## Menjalankan Lokal

```bash
npm install
npm run dev
```

Build produksi:

```bash
npm run build
```
