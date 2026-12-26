# KlikDo untuk Windows

Jendela kecil (WebView2) yang membuka situs KlikDo dan menambahkan hal yang tidak bisa dilakukan browser:

- **Scan dari Mesin** lewat WIA, TWAIN (termasuk PaperStream untuk Fujitsu/Ricoh seri fi), dan jaringan (eSCL). Memakai [NAPS2.Sdk](https://github.com/cyanfish/naps2/tree/master/NAPS2.Sdk) (LGPL, gratis).
- **Folder Otomatis** untuk ScanSnap dan mesin lain yang hanya menyimpan ke folder.
- **Pasang Driver** untuk scanner yang terhubung tanpa driver: dari Windows Update, atau dari server resmi Ricoh untuk Fujitsu seri fi dan SP (PaperStream IP). Merek lain dibukakan situs resminya. KlikDo tidak membawa driver sendiri. Alamat unduhan ada di `src/components/MissingDrivers.tsx`, server yang diizinkan di `windows/KlikDo/MakerDriver.cs`.
- **Login Google** lewat browser biasa, lalu kembali lewat `com.klikdo.scanner://auth-callback`.

Scan dari Mesin dan Folder Otomatis memerlukan paket Pro Windows, untuk 2 komputer per akun (`api/windows-devices.ts`).

Tampilannya berasal dari situs, jadi perubahan di `src/` langsung ikut tanpa memasang ulang. Pesan antara situs dan aplikasi ada di `src/utils/windowsApp.ts`.

`.github/workflows/build-windows.yml` membuat `KlikDo-Setup.exe`, mengujinya dengan scanner tiruan, dan menerbitkannya di rilis `latest-windows` saat masuk ke `main`.
Catatan masalah di komputer pengguna: `%LOCALAPPDATA%\KlikDo\log.txt`.
