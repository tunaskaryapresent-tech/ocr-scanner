import { Download, X } from 'lucide-react';
import { downloadApkUpdate, useApkUpdate } from '../utils/apkUpdate';

/** Shown in the Android app when a newer APK is published */
export function UpdateBanner() {
  const { version, hide } = useApkUpdate();
  if (!version) return null;

  return (
    <section className="kd-info-banner" aria-label="Pembaruan aplikasi">
      <div className="kd-info-open kd-update-banner">
        <span className="kd-info-icon">
          <Download size={20} />
        </span>
        <span className="kd-info-copy">
          <strong>Versi baru tersedia</strong>
          <span>
            KlikDo {version} siap diunduh. Setelah selesai, buka berkasnya lalu ketuk Pasang. Dokumen
            Anda tetap aman.
          </span>
          <button type="button" className="kd-btn kd-btn-primary cs-btn-sm" onClick={downloadApkUpdate}>
            Perbarui
          </button>
        </span>
      </div>
      <button type="button" className="kd-info-close" aria-label="Tutup pembaruan" onClick={hide}>
        <X size={17} />
      </button>
    </section>
  );
}
