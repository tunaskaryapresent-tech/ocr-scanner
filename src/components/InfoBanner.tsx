import { useState } from 'react';
import { ChevronRight, Gift, HandCoins, MonitorDown, X } from 'lucide-react';
import { pickInfoBanner, saveInfoBannerClosed, type InfoBannerId } from '../utils/banners';

const ICONS: Record<InfoBannerId, typeof Gift> = {
  affiliate: HandCoins,
  invite: Gift,
  windows: MonitorDown,
};

interface InfoBannerProps {
  canInstallWindowsApp: boolean;
  onOpen: (id: InfoBannerId) => void;
}

/** News for every user, Pro included. Closing it leaves the space empty until the next visit. */
export function InfoBanner({ canInstallWindowsApp, onOpen }: InfoBannerProps) {
  const [banner, setBanner] = useState(() => pickInfoBanner(canInstallWindowsApp));
  if (!banner) return null;
  const Icon = ICONS[banner.id];

  return (
    <section className="kd-info-banner" aria-label="Info KlikDo">
      <button type="button" className="kd-info-open" onClick={() => onOpen(banner.id)}>
        <span className="kd-info-icon">
          <Icon size={24} />
        </span>
        <span className="kd-info-copy">
          <strong>{banner.title}</strong>
          <span>{banner.text}</span>
          <em>
            {banner.action}
            <ChevronRight size={15} />
          </em>
        </span>
      </button>
      <button
        type="button"
        className="kd-info-close"
        aria-label="Tutup info"
        onClick={() => {
          saveInfoBannerClosed(banner.id);
          setBanner(null);
        }}
      >
        <X size={17} />
      </button>
    </section>
  );
}
