import { useState } from 'react';
import { CalendarClock, X } from 'lucide-react';
import type { LicenseStatus } from '../utils/licenseManager';
import { getProReminder, hideProReminder } from '../utils/proReminder';

interface ProReminderBannerProps {
  license: LicenseStatus;
  onRenew: () => void;
}

/** Shown in the last days of Pro and for two weeks after it, because nothing renews by itself */
export function ProReminderBanner({ license, onRenew }: ProReminderBannerProps) {
  const [isHidden, setIsHidden] = useState(false);
  const reminder = isHidden ? null : getProReminder(license);
  if (!reminder) return null;

  return (
    <section className="kd-info-banner" aria-label="Masa aktif Pro">
      <div className="kd-info-open kd-update-banner">
        <span className="kd-info-icon">
          <CalendarClock size={20} />
        </span>
        <span className="kd-info-copy">
          <strong>{reminder.title}</strong>
          <span>{reminder.text}</span>
          <button type="button" className="kd-btn kd-btn-primary cs-btn-sm" onClick={onRenew}>
            Perpanjang Pro
          </button>
        </span>
      </div>
      <button
        type="button"
        className="kd-info-close"
        aria-label="Tutup pengingat"
        onClick={() => {
          hideProReminder();
          setIsHidden(true);
        }}
      >
        <X size={17} />
      </button>
    </section>
  );
}
