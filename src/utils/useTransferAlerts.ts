import { useEffect, useState } from 'react';
import { fetchTransferAlerts } from './transferPayment';

const CHECK_EVERY_MS = 60_000;
const SEEN_KEY = 'klikdo_admin_payment_seen_v1';
/** Tells the open admin portal to load the new proof */
export const TRANSFER_ALERT_EVENT = 'klikdo-transfer-alert';
/** Tells the counter that an admin has just activated or rejected one */
export const TRANSFER_DECIDED_EVENT = 'klikdo-transfer-decided';

function loadSeen(): number {
  try {
    return Number(localStorage.getItem(SEEN_KEY)) || 0;
  } catch {
    return 0;
  }
}

function saveSeen(time: number): void {
  try {
    localStorage.setItem(SEEN_KEY, String(time));
  } catch {
    // Then the same proof is announced again after a restart
  }
}

/** For an admin with the app open: announces each new proof of transfer once. Returns how many wait. */
export function useTransferAlerts(
  isAdmin: boolean,
  notify: (message: string, systemTitle?: string) => void,
): number {
  const [waiting, setWaiting] = useState(0);

  useEffect(() => {
    if (!isAdmin) {
      setWaiting(0);
      return;
    }
    let isActive = true;
    let seen = loadSeen();
    const check = () => {
      void fetchTransferAlerts()
        .then(({ count, latest }) => {
          if (!isActive) return;
          setWaiting(count);
          const newest = latest ? Date.parse(latest) : 0;
          if (count === 0 || newest <= seen) return;
          seen = newest;
          saveSeen(newest);
          notify(`${count} bukti transfer menunggu konfirmasi Anda.`, 'Pembayaran KlikDo masuk');
          window.dispatchEvent(new Event(TRANSFER_ALERT_EVENT));
        })
        .catch(() => {
          // Asks again at the next turn
        });
    };
    const onVisible = () => {
      if (!document.hidden) check();
    };
    check();
    const timer = window.setInterval(check, CHECK_EVERY_MS);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener(TRANSFER_DECIDED_EVENT, check);
    return () => {
      isActive = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener(TRANSFER_DECIDED_EVENT, check);
    };
  }, [isAdmin, notify]);

  return waiting;
}
