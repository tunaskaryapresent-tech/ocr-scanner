import { useEffect, useState } from 'react';
import { PAYMENT_CONFIG } from './licenseManager';

const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;

// Kept outside the hook, because the home screen is rebuilt each time the user comes back to it
let checkedAt = 0;
let newVersion: string | null = null;
let hiddenVersion: string | null = null;

/** The newer APK version to offer, or null. Always null outside the Android app. */
export function useApkUpdate() {
  const [version, setVersion] = useState(newVersion);
  const [hidden, setHidden] = useState(hiddenVersion);

  useEffect(() => {
    const check = () => {
      const bridge = window.KlikDoAndroid;
      if (document.hidden || !bridge?.checkForUpdate) return;
      if (Date.now() - checkedAt < CHECK_EVERY_MS) return;
      checkedAt = Date.now();
      bridge.checkForUpdate();
    };
    const onUpdate = (event: Event) => {
      newVersion = (event as CustomEvent<string>).detail;
      setVersion(newVersion);
    };
    window.addEventListener('klikdo-update', onUpdate);
    document.addEventListener('visibilitychange', check);
    check();
    return () => {
      window.removeEventListener('klikdo-update', onUpdate);
      document.removeEventListener('visibilitychange', check);
    };
  }, []);

  return {
    version: version === hidden ? null : version,
    /** Hides this version until the app is started again */
    hide: () => {
      hiddenVersion = version;
      setHidden(version);
    },
  };
}

/** The browser downloads the APK, and Android then asks the user to install it over this app */
export function downloadApkUpdate(): void {
  window.KlikDoAndroid?.openExternalUrl?.(PAYMENT_CONFIG.apkDownloadUrl);
}
