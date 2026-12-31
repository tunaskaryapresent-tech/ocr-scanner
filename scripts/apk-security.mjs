/**
 * Pengamanan APK Android, dipakai oleh .github/workflows/build-apk.yml:
 *   node scripts/apk-security.mjs web              setelah npm run build, sebelum cap sync
 *   node scripts/apk-security.mjs native           setelah cap add android
 *   node scripts/apk-security.mjs check FILE.apk   memeriksa APK jadi; gagal jika ada yang longgar
 */
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/** Sertifikat kunci rilis KlikDo. Bersifat publik; Android menolak pembaruan dengan sertifikat lain. */
const RELEASE_CERT_SHA256 = '4ec0cecc71ef0450f4c532cb7427706e30bc068071862b7f55b8cff2603a684f';

/** Izin yang boleh diminta APK. Izin baru dari pustaka mana pun menggagalkan build sampai ditambahkan di sini. */
const ALLOWED_PERMISSIONS = [
  'android.permission.ACCESS_NETWORK_STATE',
  'android.permission.CAMERA',
  'android.permission.INTERNET',
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.WRITE_EXTERNAL_STORAGE', // Android 9 ke bawah saja
  'com.klikdo.scanner.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION',
];

/** Komponen yang boleh dibuka aplikasi lain. Yang kedua hanya bisa dipanggil sistem (izin DUMP). */
const ALLOWED_EXPORTED = [
  'com.klikdo.scanner.MainActivity',
  'androidx.profileinstaller.ProfileInstallReceiver',
];

function replaceOnce(text, search, replacement, what) {
  if (text.split(search).length !== 2) throw new Error(`${what} tidak ditemukan tepat satu kali`);
  return text.replace(search, () => replacement);
}

function secureWeb() {
  // Tanpa ini mesin OCR cadangan mengunduh dan menjalankan kode dari CDN di dalam aplikasi
  mkdirSync('dist/ocr-data', { recursive: true });
  cpSync('node_modules/tesseract.js/dist/worker.min.js', 'dist/ocr-data/worker.min.js');
  cpSync(
    'node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm.js',
    'dist/ocr-data/tesseract-core-simd-lstm.wasm.js',
  );

  const origin = (value) => (value?.trim() ? new URL(value.trim()).origin : '');
  const supabase = origin(process.env.VITE_SUPABASE_URL);
  const connect = [
    "'self'",
    'blob:',
    'data:',
    supabase,
    supabase.replace(/^https:/, 'wss:'),
    origin(process.env.VITE_API_BASE_URL) || 'https://ocr-scanner-rho.vercel.app',
    'https://www.googleapis.com',
    // Data bahasa OCR cadangan: hanya data, bukan kode
    'https://cdn.jsdelivr.net/npm/@tesseract.js-data/',
  ].filter(Boolean);
  // Hanya kode yang dibawa APK yang boleh berjalan
  const policy = [
    "default-src 'self'",
    "script-src 'self' blob: 'wasm-unsafe-eval'",
    "worker-src 'self' blob:",
    `connect-src ${connect.join(' ')}`,
    "img-src 'self' data: blob: https:",
    "media-src 'self' blob:",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' data: https://fonts.gstatic.com",
    "frame-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
  const file = 'dist/index.html';
  writeFileSync(
    file,
    replaceOnce(
      readFileSync(file, 'utf8'),
      '<meta charset="UTF-8" />',
      `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${policy}" />`,
      'Meta charset di dist/index.html',
    ),
  );
}

function secureNative() {
  const manifest = 'android/app/src/main/AndroidManifest.xml';
  let xml = readFileSync(manifest, 'utf8');
  // Token login dan dokumen tidak ikut backup cloud Android atau backup lewat kabel USB
  xml = replaceOnce(
    xml,
    'android:allowBackup="true"',
    'android:allowBackup="false"\n        android:usesCleartextTraffic="false"',
    'allowBackup',
  );
  // Aplikasi lain tidak bisa menyisipkan layar palsu ke tumpukan layar KlikDo (Android 10 ke bawah)
  xml = replaceOnce(
    xml,
    'android:launchMode="singleTask"',
    'android:launchMode="singleTask"\n            android:taskAffinity=""',
    'launchMode',
  );
  writeFileSync(manifest, xml);

  // Bawaan Capacitor membuka seluruh penyimpanan bersama dan seluruh cache
  writeFileSync(
    'android/app/src/main/res/xml/file_paths.xml',
    `<?xml version="1.0" encoding="utf-8"?>
<paths xmlns:android="http://schemas.android.com/apk/res/android">
    <!-- File yang sedang dibagikan -->
    <cache-path name="shared" path="shared/" />
    <!-- Hasil simpan di Android 9 ke bawah -->
    <external-path name="saved" path="Download/KlikDo/" />
    <!-- Foto dari kamera lewat pemilih file Capacitor -->
    <external-files-path name="camera" path="Pictures/" />
</paths>
`,
  );
}

function checkApk(apk) {
  const tools = process.env.BUILD_TOOLS;
  if (!tools) throw new Error('BUILD_TOOLS belum diisi');
  const run = (tool, ...args) =>
    execFileSync(path.join(tools, tool), args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const tree = run('aapt2', 'dump', 'xmltree', apk, '--file', 'AndroidManifest.xml');
  const problems = [];

  // Satu blok per elemen: baris "E:" beserta atributnya
  const elements = tree.split(/\n(?=\s*E: )/).map((block) => ({
    tag: block.match(/E: (\S+)/)?.[1],
    attr: (name) => block.match(new RegExp(`[:/]${name}\\(0x[0-9a-f]+\\)=(?:"([^"]*)"|(\\S+))`))?.slice(1).find((v) => v !== undefined),
  }));
  const app = elements.find((e) => e.tag === 'application');
  if (!app) throw new Error('Manifest tidak terbaca');
  if (app.attr('debuggable') === 'true') problems.push('APK bisa di-debug');
  if (app.attr('allowBackup') !== 'false') problems.push('allowBackup tidak dimatikan');
  if (app.attr('usesCleartextTraffic') !== 'false') problems.push('Koneksi tanpa enkripsi tidak dimatikan');

  const permissions = elements.filter((e) => e.tag?.startsWith('uses-permission')).map((e) => e.attr('name'));
  if (!permissions.includes('android.permission.INTERNET')) throw new Error('Daftar izin tidak terbaca');
  for (const name of permissions) {
    if (!ALLOWED_PERMISSIONS.includes(name)) problems.push(`Izin baru: ${name}`);
  }
  const exported = elements
    .filter((e) => ['activity', 'activity-alias', 'service', 'receiver', 'provider'].includes(e.tag))
    .filter((e) => e.attr('exported') === 'true')
    .map((e) => e.attr('name'));
  if (!exported.includes(ALLOWED_EXPORTED[0])) throw new Error('Daftar komponen tidak terbaca');
  for (const name of exported) {
    if (!ALLOWED_EXPORTED.includes(name)) problems.push(`Komponen terbuka untuk aplikasi lain: ${name}`);
  }

  const html = execFileSync('unzip', ['-p', apk, 'assets/public/index.html'], { encoding: 'utf8' });
  if (!html.includes('Content-Security-Policy')) problems.push('Content-Security-Policy tidak ada');

  if (process.env.IS_RELEASE === 'true') {
    const certs = run('apksigner', 'verify', '--print-certs', apk);
    const found = [...certs.matchAll(/certificate SHA-256 digest: ([0-9a-f]{64})/g)].map((m) => m[1]);
    if (found.length === 0 || found.some((sha) => sha !== RELEASE_CERT_SHA256)) {
      problems.push(`Sertifikat bukan kunci rilis KlikDo: ${found.join(', ') || 'tidak terbaca'}`);
    }
  }

  if (problems.length > 0) {
    for (const problem of problems) console.error(`::error::${problem}`);
    process.exit(1);
  }
  console.log(`Pemeriksaan keamanan APK lolos. Izin: ${permissions.length}, komponen terbuka: ${exported.length}.`);
}

const [mode, apk] = process.argv.slice(2);
if (mode === 'web') secureWeb();
else if (mode === 'native') secureNative();
else if (mode === 'check' && apk) checkApk(apk);
else throw new Error('Pakai: apk-security.mjs web | native | check FILE.apk');
