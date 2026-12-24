# Kunci Rilis APK KlikDo

Android hanya mau memasang versi baru di atas versi lama jika keduanya ditandatangani dengan kunci yang sama. Kunci itu disimpan di GitHub Secrets dan dipakai oleh `.github/workflows/build-apk.yml` setiap kali `main` berubah.

**Jangan pernah commit kunci atau password-nya. Repo ini publik.**

## Membuat kunci (sekali saja, di Windows)

1. Buka [halaman GitHub Secrets](https://github.com/tunaskaryapresent-tech/ocr-scanner/settings/secrets/actions).
2. Buka PowerShell dari menu Start, lalu jalankan:

   ```powershell
   irm https://raw.githubusercontent.com/tunaskaryapresent-tech/ocr-scanner/main/scripts/buat-kunci-apk.ps1 | iex
   ```

3. Skrip menyalin dua nilai bergantian. Untuk masing-masing, klik **New repository secret**, isi namanya, lalu tempel nilainya:
   - `ANDROID_KEYSTORE_BASE64`
   - `ANDROID_KEYSTORE_PASSWORD`
4. Cadangkan folder `Documents\KlikDo-Kunci-APK` ke tempat pribadi, misalnya flashdisk. GitHub tidak bisa menampilkan kembali isi secret.

Menjalankan skrip lagi di komputer yang sama memakai kunci yang sudah ada, bukan membuat yang baru.

## Yang perlu diingat

- Jika kunci hilang atau diganti, semua pengguna harus menghapus aplikasi dan memasang ulang, dan riwayat scan di HP mereka ikut terhapus.
- Jika secret belum diisi, build `main` gagal dengan pesan yang jelas dan APK di halaman rilis tidak berubah.
- Build dari pull request memakai kunci sekali pakai. APK-nya hanya untuk uji dan tidak diterbitkan.
- Nomor versi APK mengikuti nomor build workflow. Jangan mengganti nama file `build-apk.yml`, karena nomornya akan kembali ke 1 dan Android menolak pembaruan dengan nomor lebih rendah.
- Login Google tidak bergantung pada kunci ini, karena aplikasi login lewat browser dan kembali dengan tautan `com.klikdo.scanner://auth-callback`.
