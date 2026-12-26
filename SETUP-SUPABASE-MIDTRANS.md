# Panduan Aktivasi KlikDo: Login Google + Midtrans QRIS + Portal Admin

Seluruh kode backend (`api/`), skema database (`supabase/schema.sql`), checkout QRIS otomatis, dan Portal Admin (`/admin`) sudah terpasang. Ikuti 4 langkah singkat ini (sekitar 5 menit) agar semuanya aktif 100% live:

## 1. Buat Project Supabase (Gratis) & Jalankan SQL
1. Buka [supabase.com](https://supabase.com) → **New Project** (pilih region **Singapore**).
2. Buka menu **SQL Editor → New Query**, salin seluruh isi file `supabase/schema.sql`, lalu klik **Run**.
3. Buka **Project Settings → API**, catat 3 nilai ini:
   - **Project URL** (`SUPABASE_URL` & `VITE_SUPABASE_URL`)
   - **anon public key** (`VITE_SUPABASE_ANON_KEY`)
   - **service_role secret key** (`SUPABASE_SERVICE_ROLE_KEY`)

## 2. Aktifkan Login Google di Supabase
1. Buka [Google Cloud Console](https://console.cloud.google.com/apis/credentials) → **Create Credentials → OAuth client ID (Web application)**.
2. Isi **Authorized redirect URI** dari Supabase Dashboard (**Authentication → Providers → Google**, formatnya `https://<PROJECT_REF>.supabase.co/auth/v1/callback`).
3. Masukkan **Client ID** & **Client Secret** Google ke Supabase **Authentication → Providers → Google → Enable**.
4. Di Supabase **Authentication → URL Configuration**:
   - **Site URL**: `https://ocr-scanner-rho.vercel.app`
   - **Redirect URLs** (tambahkan ketiganya):
     - `https://ocr-scanner-rho.vercel.app/**`
     - `http://localhost:5173/**`
     - `com.klikdo.scanner://auth-callback` (untuk Login Google di APK Android!)

## Pembayaran lewat Mayar (pengganti Midtrans)
1. Buka [web.mayar.id/api-keys](https://web.mayar.id/api-keys) dan buat kunci dengan izin **Read & Write**.
2. Simpan sebagai `MAYAR_API_KEY` di **Vercel → Settings → Environment Variables** (Production, Sensitive), lalu **Redeploy**.

Selama kunci ini terisi, semua paket dibayar lewat Mayar dan bagian Midtrans di bawah tidak diperlukan. Webhook tidak perlu diatur: KlikDo menanyakan status pembayaran langsung ke Mayar. Hapus kunci ini untuk kembali ke Midtrans.

## 3. Hubungkan Midtrans QRIS Otomatis
1. Daftar/login di [dashboard.midtrans.com](https://dashboard.midtrans.com) (bisa mulai dari mode **Sandbox** untuk tes gratis, lalu pindah ke **Production** setelah verifikasi akun).
2. Pastikan metode pembayaran **QRIS / GoPay** aktif di menu **Settings → Payment Methods**.
3. Buka **Settings → Access Keys**, salin **Server Key** (`MIDTRANS_SERVER_KEY`).
4. Buka **Settings → Configuration → Payment Notification URL**, isi dengan:
   ```text
   https://ocr-scanner-rho.vercel.app/api/midtrans/webhook
   ```

## 4. Masukkan Environment Variables di Vercel (+ GitHub Secrets untuk APK)
Buka **Vercel Dashboard → Project `ocr-scanner` → Settings → Environment Variables**, tambahkan:

| Nama Variable | Nilai | Tipe |
| :--- | :--- | :--- |
| `VITE_SUPABASE_URL` | `https://xxxx.supabase.co` | Public |
| `VITE_SUPABASE_ANON_KEY` | `eyJhbGciOi...` | Public |
| `SUPABASE_URL` | `https://xxxx.supabase.co` | Secret |
| `SUPABASE_SERVICE_ROLE_KEY` | `eyJhbGciOi...` (service_role) | Secret |
| `MIDTRANS_SERVER_KEY` | `SB-Mid-server-...` / `Mid-server-...` | Secret |
| `MIDTRANS_IS_PRODUCTION` | `false` (Sandbox) atau `true` (Live) | Public |
| `ADMIN_EMAILS` | `emailanda@gmail.com` | Public |

Lalu klik **Redeploy** di Vercel!

**Bonus untuk APK Android (GitHub Actions)**:
Tambahkan `VITE_SUPABASE_URL` dan `VITE_SUPABASE_ANON_KEY` di **GitHub Repo → Settings → Secrets and variables → Actions**, lalu jalankan ulang workflow **Build KlikDo Android APK** agar fitur Login Google + Midtrans QRIS juga aktif di dalam APK.

## 5. Aktifkan Backup Google Drive (fitur Pro)
Dokumen dikirim langsung dari perangkat ke Google Drive pengguna, tidak lewat server KlikDo atau Supabase. Menu backup baru muncul setelah langkah 4.

1. Di project Google Cloud yang sama dengan login Google, buka [Google Drive API](https://console.cloud.google.com/apis/library/drive.googleapis.com) → **Enable**.
2. Buka [Google Auth Platform → Branding](https://console.cloud.google.com/auth/branding) dan isi: Authorized domain `ocr-scanner-rho.vercel.app` (biarkan domain Supabase yang sudah ada), Home page `https://ocr-scanner-rho.vercel.app`, Privacy policy `https://ocr-scanner-rho.vercel.app/privasi`, Terms of service `https://ocr-scanner-rho.vercel.app/syarat`, dan email kontak. Tanpa ini tombol **Publish app** tidak bisa diklik.
3. Buka [Google Auth Platform → Audience](https://console.cloud.google.com/auth/audience). Jika statusnya **Testing**, klik **Publish app**. Dalam mode Testing hanya pengguna uji yang bisa menghubungkan Drive, dan izinnya habis setelah 7 hari. Izin yang dipakai (`drive.file`) termasuk non-sensitif menurut Google.
4. Di Vercel, tambahkan `GOOGLE_CLIENT_ID` dan `GOOGLE_CLIENT_SECRET` (sama dengan yang diisi di Supabase **Authentication → Providers → Google**), lalu **Redeploy**.

## 6. Aktifkan Kirim ke Perangkat (HP dan Windows)
File dikirim langsung antar perangkat (WebRTC). Supabase Realtime hanya menunjukkan perangkat yang online dan meneruskan data sambungan.

1. Di Supabase **SQL Editor**, jalankan bagian terakhir `supabase/schema.sql` ("Kirim ke Perangkat"). Sebelum itu, menu tampil tetapi tidak menemukan perangkat.
2. Tidak ada kunci baru. Paket gratis Supabase mengizinkan 200 perangkat online bersamaan.

Dua jaringan yang berbeda (misalnya data seluler dan WiFi kantor) tidak selalu bisa tersambung langsung. Pada WiFi yang sama biasanya bisa.

---
### Cara Membuka Portal Admin
- Buka **`https://ocr-scanner-rho.vercel.app/admin`** di browser, atau login akun Google Admin Anda di **Pengaturan** lalu ketuk **Buka Portal Admin KlikDo**.
