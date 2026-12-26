import { Download, ExternalLink, Loader2, Usb } from 'lucide-react';
import { sendToWindows, type MissingDriver } from '../utils/windowsApp';

interface DriverSource {
  maker: string;
  /** Download page of the maker, because driver sites of others often carry malware */
  page: string;
  /** Installer that the app can fetch from the maker by itself */
  installer?: string;
}

const PAPERSTREAM = 'https://origin.pfultd.com/downloads/IMAGE/fi';

/** PaperStream IP (TWAIN), by the version that Ricoh offers for each fi and SP machine */
function findPaperStream(name: string): string | undefined {
  if (/\bsp-?(1120|1125|1130|1425|2230|2240)/i.test(name)) {
    return `${PAPERSTREAM}/psip-twain32-sp/3421/PSIPTWAIN-SP-3_42_1.exe`;
  }
  const model = /\bfi-?(\d{4}[a-z]*|65f|70f|800r)/i.exec(name)?.[1].toLowerCase() ?? '';
  if (/^(8600|8700)/.test(model)) return `${PAPERSTREAM}/psip-twain32/3560/PSIPTWAIN-3_56_0.exe`;
  if (/^(6110|6130z|6140z|6230z|6240z)/.test(model)) {
    return `${PAPERSTREAM}/psip-twain32/3100/PSIPTWAIN-3_10_0.exe`;
  }
  if (/^(5530c2|6670|6750s|6770)/.test(model)) return `${PAPERSTREAM}/psip-twain32/3200/PSIPTWAIN-3_20_0.exe`;
  if (/^(65f|70f|800r|5950|6400|6800|7\d{3}|8[01289]\d{2})/.test(model)) {
    return `${PAPERSTREAM}/psip-twain32/3402/PSIPTWAIN-3_40_2.exe`;
  }
  return undefined;
}

function findSource({ id, name }: MissingDriver): DriverSource | null {
  switch (id.slice(0, 4)) {
    case '04C5':
    case '05CA':
      if (/scansnap/i.test(name)) {
        return { maker: 'ScanSnap', page: 'https://www.pfu.ricoh.com/global/scanners/scansnap/dl/' };
      }
      return {
        maker: 'Fujitsu/Ricoh',
        page: 'https://www.pfu.ricoh.com/global/scanners/fi/dl/',
        installer: findPaperStream(name),
      };
    case '04B8':
      return { maker: 'Epson', page: 'https://www.epson.co.id/Support/sl/s' };
    case '04A9':
    case '1083': {
      const model = name.replace(/^(scanner\s+)?canon\s*/i, '');
      return {
        maker: 'Canon',
        page: `https://id.canon/id/support/search${model ? `?q=${encodeURIComponent(model)}` : ''}`,
      };
    }
    case '03F0':
    case '04E8':
      return { maker: 'HP', page: 'https://support.hp.com/drivers' };
    case '04F9':
      return { maker: 'Brother', page: 'https://support.brother.com/g/b/countrytop.aspx?c=id&lang=en' };
    case '043D':
      return { maker: 'Lexmark', page: 'https://support.lexmark.com/' };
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
  const source = findSource(driver);
  const installer = source?.installer;
  const isBusy = !['available', 'notFound', 'failed', 'restart'].includes(state);
  const canUseWindows = state === 'available' || (state === 'failed' && !installer);
  const canUseMaker = installer !== undefined && (state === 'notFound' || state === 'failed');

  return (
    <div className="kd-driver" role="status">
      {isBusy ? <Loader2 size={20} className="kd-spin" /> : <Usb size={20} />}
      <div>
        <strong>{name}</strong>
        <p>{describe(driver, source)}</p>
        {(canUseWindows || canUseMaker) && (
          <button
            type="button"
            className="cs-btn cs-btn-primary"
            onClick={() =>
              sendToWindows(
                canUseMaker ? { type: 'installMakerDriver', id, url: installer } : { type: 'installDriver', id },
              )
            }
          >
            <Download size={15} />
            <span>{state === 'failed' ? 'Coba Lagi' : 'Pasang Driver'}</span>
          </button>
        )}
        {source && (state === 'failed' || (state === 'notFound' && !installer)) && (
          <button
            type="button"
            className="cs-btn cs-btn-secondary"
            onClick={() => sendToWindows({ type: 'openUrl', url: source.page })}
          >
            <ExternalLink size={15} />
            <span>Buka Situs {source.maker}</span>
          </button>
        )}
      </div>
    </div>
  );
}

function describe({ state, percent }: MissingDriver, source: DriverSource | null): string {
  switch (state) {
    case 'searching':
      return 'Mesin terhubung, tetapi drivernya belum ada. Mencari driver di Windows Update...';
    case 'available':
      return 'Driver belum terpasang. Klik Pasang Driver, lalu pilih Ya saat Windows meminta izin.';
    case 'installing':
      return 'Mengunduh dan memasang driver. Ini bisa memakan beberapa menit.';
    case 'downloading':
      return `Mengunduh driver resmi dari ${source?.maker ?? 'pembuat mesin'}: ${percent}%`;
    case 'makerInstaller':
      return 'Ikuti langkah di jendela pemasangan sampai selesai. KlikDo mencari ulang mesin setelah itu.';
    case 'restart':
      return 'Driver sudah terpasang. Nyalakan ulang komputer, lalu buka KlikDo lagi.';
    case 'failed':
      return 'Driver gagal dipasang. Periksa internet, lalu coba lagi.';
    case 'notFound':
      if (source?.installer) {
        return `Driver belum terpasang. KlikDo bisa mengunduhnya dari server resmi ${source.maker} (sekitar 250 MB), lalu membuka pemasangnya.`;
      }
      return source
        ? 'Driver mesin ini tidak ada di Windows Update. Unduh dan pasang dari situs resminya. KlikDo mencari ulang mesin setelah drivernya terpasang.'
        : 'Driver mesin ini tidak ada di Windows Update. Pasang driver dari situs resmi mereknya. KlikDo mencari ulang mesin setelah drivernya terpasang.';
  }
}
