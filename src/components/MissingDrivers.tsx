import { Download, ExternalLink, Loader2, Usb } from 'lucide-react';
import { sendToWindows, type MissingDriver } from '../utils/windowsApp';

interface DriverSite {
  label: string;
  url: string;
}

/** Download pages of the makers themselves, because driver sites of others often carry malware */
function findDriverSite({ id, name }: MissingDriver): DriverSite | null {
  switch (id.slice(0, 4)) {
    case '04C5':
    case '05CA':
      if (/scansnap/i.test(name)) {
        return { label: 'Unduh ScanSnap Home', url: 'https://www.pfu.ricoh.com/global/scanners/scansnap/dl/' };
      }
      return { label: 'Unduh dari Fujitsu/Ricoh', url: 'https://www.pfu.ricoh.com/global/scanners/fi/dl/' };
    case '04B8':
      return { label: 'Unduh dari Epson', url: 'https://www.epson.co.id/Support/sl/s' };
    case '04A9':
    case '1083': {
      const model = name.replace(/^(scanner\s+)?canon\s*/i, '');
      return {
        label: 'Unduh dari Canon',
        url: `https://id.canon/id/support/search${model ? `?q=${encodeURIComponent(model)}` : ''}`,
      };
    }
    case '03F0':
    case '04E8':
      return { label: 'Unduh dari HP', url: 'https://support.hp.com/drivers' };
    case '04F9':
      return { label: 'Unduh dari Brother', url: 'https://support.brother.com/' };
    case '043D':
      return { label: 'Unduh dari Lexmark', url: 'https://support.lexmark.com/' };
    default:
      return null;
  }
}

/** Offers the driver for connected scanners that Windows cannot use yet */
export function MissingDrivers({ drivers }: { drivers: MissingDriver[] }) {
  return drivers.map((driver) => <DriverCard key={driver.id} driver={driver} />);
}

function DriverCard({ driver }: { driver: MissingDriver }) {
  const { id, name, state } = driver;
  const site = findDriverSite(driver);
  const isBusy = state === 'searching' || state === 'installing';
  const isOffered = state === 'available' || state === 'failed';

  return (
    <div className="kd-driver" role="status">
      {isBusy ? <Loader2 size={20} className="kd-spin" /> : <Usb size={20} />}
      <div>
        <strong>{name}</strong>
        <p>{describe(state, site)}</p>
        {isOffered && (
          <button
            type="button"
            className="cs-btn cs-btn-primary"
            onClick={() => sendToWindows({ type: 'installDriver', id })}
          >
            <Download size={15} />
            <span>{state === 'failed' ? 'Coba Lagi' : 'Pasang Driver'}</span>
          </button>
        )}
        {site && (state === 'notFound' || state === 'failed') && (
          <button
            type="button"
            className="cs-btn cs-btn-secondary"
            onClick={() => sendToWindows({ type: 'openUrl', url: site.url })}
          >
            <ExternalLink size={15} />
            <span>{site.label}</span>
          </button>
        )}
      </div>
    </div>
  );
}

function describe(state: MissingDriver['state'], site: DriverSite | null): string {
  switch (state) {
    case 'searching':
      return 'Mesin terhubung, tetapi drivernya belum ada. Mencari driver di Windows Update...';
    case 'available':
      return 'Driver belum terpasang. Klik Pasang Driver, lalu pilih Ya saat Windows meminta izin.';
    case 'installing':
      return 'Mengunduh dan memasang driver. Ini bisa memakan beberapa menit.';
    case 'restart':
      return 'Driver sudah terpasang. Nyalakan ulang komputer, lalu buka KlikDo lagi.';
    case 'failed':
      return 'Driver gagal dipasang. Periksa internet, lalu coba lagi.';
    case 'notFound':
      return site
        ? 'Driver mesin ini tidak ada di Windows Update. Unduh dan pasang dari situs resminya. KlikDo mencari ulang mesin setelah drivernya terpasang.'
        : 'Driver mesin ini tidak ada di Windows Update. Pasang driver dari situs resmi mereknya. KlikDo mencari ulang mesin setelah drivernya terpasang.';
  }
}
