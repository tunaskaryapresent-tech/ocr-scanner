import { isWindowsApp } from './windowsApp';

export interface DeviceInfo {
  os: 'Android' | 'iOS' | 'Windows' | 'macOS' | 'Linux' | 'Lainnya';
  formFactor: 'HP / Ponsel' | 'Tablet' | 'Desktop';
  runtime: 'APK Android' | 'Aplikasi Windows' | 'Aplikasi PWA' | 'Browser Web';
  browser: string;
  modelHint: string;
  hasCameraApi: boolean;
  supportsNotifications: boolean;
}

const STORAGE_NOTIF_ENABLED = 'klikdo_notif_enabled_v1';

interface KlikDoAndroidBridge {
  saveBase64File?: (base64: string, fileName: string, mimeType: string) => void;
  showNotification?: (title: string, body: string) => void;
  getDeviceModel?: () => string;
}

function getAndroidBridge(): KlikDoAndroidBridge | undefined {
  return (window as unknown as { KlikDoAndroid?: KlikDoAndroidBridge }).KlikDoAndroid;
}

/**
 * Detects the active device OS, form factor, runtime (APK / PWA / Browser),
 * and hardware capabilities cleanly on-device.
 */
export function detectDeviceInfo(): DeviceInfo {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  const bridge = typeof window !== 'undefined' ? getAndroidBridge() : undefined;

  let os: DeviceInfo['os'] = 'Lainnya';
  if (/Android/i.test(ua)) os = 'Android';
  else if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS';
  else if (/Windows/i.test(ua)) os = 'Windows';
  else if (/Mac OS X|Macintosh/i.test(ua)) os = 'macOS';
  else if (/Linux/i.test(ua)) os = 'Linux';

  const isTablet = /iPad|Tablet/i.test(ua) || (os === 'Android' && !/Mobile/i.test(ua));
  const isMobile = /Mobile|iPhone|Android/i.test(ua) && !isTablet;
  const formFactor: DeviceInfo['formFactor'] = isTablet
    ? 'Tablet'
    : isMobile
      ? 'HP / Ponsel'
      : 'Desktop';

  const isStandalone =
    typeof window !== 'undefined' &&
    (window.matchMedia?.('(display-mode: standalone)').matches ||
      Boolean((navigator as unknown as { standalone?: boolean }).standalone));

  const runtime: DeviceInfo['runtime'] = bridge
    ? 'APK Android'
    : isWindowsApp()
      ? 'Aplikasi Windows'
      : isStandalone
        ? 'Aplikasi PWA'
        : 'Browser Web';

  let browser = 'Browser';
  if (bridge || isWindowsApp()) browser = 'KlikDo Native';
  else if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/OPR\//i.test(ua)) browser = 'Opera';
  else if (/Chrome\//i.test(ua)) browser = 'Chrome';
  else if (/Safari\//i.test(ua)) browser = 'Safari';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';

  let modelHint = `${os} • ${formFactor}`;
  if (bridge?.getDeviceModel) {
    try {
      const m = bridge.getDeviceModel();
      if (m) modelHint = m;
    } catch {
      // ignore
    }
  } else if (os === 'Android') {
    const match = ua.match(/Android\s[\d.]+;\s*([^;)]+)/i);
    if (match?.[1] && !/^(wv|K)$/i.test(match[1].trim())) {
      modelHint = match[1].trim();
    }
  }

  const hasCameraApi =
    typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia);

  const supportsNotifications =
    Boolean(bridge?.showNotification) ||
    (typeof window !== 'undefined' && 'Notification' in window);

  return {
    os,
    formFactor,
    runtime,
    browser,
    modelHint,
    hasCameraApi,
    supportsNotifications,
  };
}

export function getNotificationPermissionState(): NotificationPermission | 'unsupported' {
  const bridge = typeof window !== 'undefined' ? getAndroidBridge() : undefined;
  if (bridge?.showNotification) return 'granted';
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
  return Notification.permission;
}

export function isNotificationsEnabled(): boolean {
  try {
    const saved = localStorage.getItem(STORAGE_NOTIF_ENABLED);
    if (saved !== null) return saved === '1';
  } catch {
    // ignore
  }
  return getNotificationPermissionState() === 'granted';
}

export function setNotificationsEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(STORAGE_NOTIF_ENABLED, enabled ? '1' : '0');
  } catch {
    // ignore
  }
}

export async function requestDeviceNotificationPermission(): Promise<boolean> {
  const bridge = typeof window !== 'undefined' ? getAndroidBridge() : undefined;
  if (bridge?.showNotification) {
    setNotificationsEnabled(true);
    return true;
  }
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return false;
  }
  if (Notification.permission === 'granted') {
    setNotificationsEnabled(true);
    return true;
  }
  if (Notification.permission === 'denied') {
    setNotificationsEnabled(false);
    return false;
  }
  try {
    const res = await Notification.requestPermission();
    const ok = res === 'granted';
    setNotificationsEnabled(ok);
    return ok;
  } catch {
    return false;
  }
}

/**
 * Sends a real mobile/desktop notification (Android Native Notification in APK,
 * or Service Worker / Web Notification in PWA & Browser) if enabled.
 */
export async function sendDeviceNotification(title: string, body: string): Promise<void> {
  if (!isNotificationsEnabled()) return;

  const bridge = typeof window !== 'undefined' ? getAndroidBridge() : undefined;
  if (bridge?.showNotification) {
    try {
      bridge.showNotification(title, body);
      return;
    } catch {
      // fall through
    }
  }

  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.ready;
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(title, {
          body,
          icon: '/favicon.svg',
          badge: '/favicon.svg',
          tag: 'klikdo-alert',
        });
        return;
      }
    }
  } catch {
    // fall back to window Notification
  }

  try {
    const notif = new Notification(title, {
      body,
      icon: '/favicon.svg',
    });
    notif.onclick = () => {
      try {
        window.focus();
      } catch {
        // ignore
      }
      notif.close();
    };
  } catch {
    // ignore if browser blocks constructor
  }
}
