import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DeviceLink,
  type DeviceProfile,
  type LinkStatus,
  type OnlineDevice,
  type Transfer,
} from './deviceLink';
import type { DeviceInfo } from './deviceNotifier';
import type { ItemHeader, TransferItem } from './deviceTransfer';
import type { DocumentSummary } from './documentLibrary';
import { supabase } from './supabaseClient';

const STORAGE_KEY = 'klikdo_device_link_v1';
/** Wait after the last change, so that one editing session becomes one delivery */
const AUTO_SEND_DELAY_MS = 8_000;
const AUTO_RETRY_MS = 5 * 60_000;
/** A phone in the background gets cut off by its system anyway */
const PHONE_HIDDEN_MS = 30_000;
const MAX_LISTED_TRANSFERS = 20;

interface LinkSettings {
  /** Start of automatic sending; documents from before are not sent. Null while it is off. */
  autoSince: number | null;
  /** Per device: the version of each document it already has */
  delivered: Record<string, Record<string, number>>;
  /** Versions that came from another device, which are not passed on */
  received: Record<string, number>;
}

function loadSettings(): LinkSettings {
  const empty: LinkSettings = { autoSince: null, delivered: {}, received: {} };
  try {
    return { ...empty, ...JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') };
  } catch {
    return empty;
  }
}

function changeSettings(change: (settings: LinkSettings) => void): void {
  const settings = loadSettings();
  change(settings);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Without storage a document may be offered twice, and the other device declines it
  }
}

function describeDevice(deviceId: string, info: DeviceInfo): DeviceProfile {
  const isWindowsApp = navigator.userAgent.includes('KlikDoWindows/');
  const isComputer = info.formFactor === 'Desktop';
  return {
    deviceId,
    name: isComputer
      ? `Komputer ${info.os === 'Lainnya' ? '' : info.os}`.trim()
      : info.modelHint.split(' • ')[0],
    detail: isWindowsApp ? 'Aplikasi Windows' : `${info.runtime} • ${info.browser}`,
    kind: isComputer ? 'computer' : 'phone',
  };
}

interface DeviceLinkOptions {
  account: { id: string } | null;
  deviceId: string;
  deviceInfo: DeviceInfo;
  documents: DocumentSummary[];
  /** Stores the open document first, so that its latest changes count */
  flushOpenDocument: () => void;
  onDocumentReceived: (id: string) => void;
  onNotify: (message: string, systemTitle?: string) => void;
}

export interface DeviceLinkState {
  status: LinkStatus;
  devices: OnlineDevice[];
  transfers: Transfer[];
  autoSend: boolean;
  send: (device: OnlineDevice, items: TransferItem[]) => void;
  setAutoSend: (enabled: boolean) => void;
  retry: () => void;
}

export function useDeviceLink(options: DeviceLinkOptions): DeviceLinkState {
  const { account, deviceId, deviceInfo, documents } = options;
  const accountId = account?.id ?? null;
  const [status, setStatus] = useState<LinkStatus>('off');
  const [devices, setDevices] = useState<OnlineDevice[]>([]);
  const [transfers, setTransfers] = useState<Transfer[]>([]);
  const [autoSince, setAutoSince] = useState(() => loadSettings().autoSince);
  const [autoRetry, setAutoRetry] = useState(0);
  const profile = useMemo(() => describeDevice(deviceId, deviceInfo), [deviceId, deviceInfo]);
  const linkRef = useRef<DeviceLink | null>(null);
  /** Automatic deliveries under way, as "device/document/version" */
  const autoPendingRef = useRef(new Map<string, { target: string; id: string; version: number }>());
  const latest = useRef(options);
  latest.current = options;

  useEffect(() => {
    if (!supabase || !accountId) return;

    const onReceived = (header: ItemHeader, from: DeviceProfile) => {
      const { onDocumentReceived, onNotify } = latest.current;
      if (header.kind === 'document' && header.documentId) {
        const { documentId, updatedAt = 0 } = header;
        changeSettings((s) => {
          s.received[documentId] = updatedAt;
        });
        onDocumentReceived(documentId);
      }
      // The APK posts its own notification for a file that it saves
      const isAnnounced = header.kind === 'file' && Boolean(window.KlikDoAndroid);
      onNotify(
        `${header.title} diterima dari ${from.name}`,
        isAnnounced ? undefined : 'File Diterima — KlikDo',
      );
    };

    const onTransfer = (transfer: Transfer) => {
      if (transfer.auto && transfer.state !== 'waiting' && transfer.state !== 'active') {
        const pending = autoPendingRef.current.get(transfer.id);
        autoPendingRef.current.delete(transfer.id);
        if (pending && transfer.state === 'done') {
          changeSettings((s) => {
            (s.delivered[pending.target] ??= {})[pending.id] = pending.version;
          });
        } else if (transfer.state === 'failed') {
          window.setTimeout(() => setAutoRetry((n) => n + 1), AUTO_RETRY_MS);
        }
      }
      setTransfers((prev) => {
        const known = prev.some((t) => t.id === transfer.id);
        const next = known
          ? prev.map((t) => (t.id === transfer.id ? transfer : t))
          : // A new try takes the place of the failed one
            [
              transfer,
              ...prev.filter(
                (t) =>
                  t.state !== 'failed' ||
                  t.title !== transfer.title ||
                  t.deviceName !== transfer.deviceName ||
                  t.direction !== transfer.direction,
              ),
            ];
        return next.filter(
          (t, i) => i < MAX_LISTED_TRANSFERS || t.state === 'waiting' || t.state === 'active',
        );
      });
    };

    const link = new DeviceLink(supabase, accountId, profile, {
      onStatus: setStatus,
      onDevices: setDevices,
      onTransfer,
      beforeIncoming: () => latest.current.flushOpenDocument(),
      onReceived,
    });
    linkRef.current = link;
    void link.connect();

    let hiddenTimer: number | null = null;
    const goQuiet = () => {
      hiddenTimer = null;
      if (link.isBusy) hiddenTimer = window.setTimeout(goQuiet, PHONE_HIDDEN_MS);
      else link.disconnect();
    };
    let hiddenAt = 0;
    const onVisibility = () => {
      if (hiddenTimer !== null) window.clearTimeout(hiddenTimer);
      hiddenTimer = null;
      if (document.visibilityState === 'hidden') {
        hiddenAt = Date.now();
        if (profile.kind === 'phone') hiddenTimer = window.setTimeout(goQuiet, PHONE_HIDDEN_MS);
        return;
      }
      // The timer may not have run while the phone slept, and the old connection is then dead
      const wasAway = Date.now() - hiddenAt > PHONE_HIDDEN_MS;
      if (profile.kind === 'phone' && wasAway && !link.isBusy) link.disconnect();
      void link.connect();
    };
    const onOnline = () => void link.connect();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('online', onOnline);
    return () => {
      if (hiddenTimer !== null) window.clearTimeout(hiddenTimer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('online', onOnline);
      linkRef.current = null;
      link.disconnect();
      setTransfers([]);
    };
  }, [accountId, profile]);

  // Automatic sending, also of what was scanned while the other device was off
  useEffect(() => {
    if (autoSince === null || devices.length === 0) return;
    const timer = window.setTimeout(() => {
      const { delivered, received } = loadSettings();
      const pending = [...autoPendingRef.current.values()];
      for (const device of devices) {
        const items = documents
          .filter(
            ({ id, updatedAt }) =>
              updatedAt > autoSince &&
              updatedAt > (received[id] ?? 0) &&
              updatedAt > (delivered[device.deviceId]?.[id] ?? 0) &&
              !pending.some(
                (p) => p.target === device.deviceId && p.id === id && p.version >= updatedAt,
              ),
          )
          .reverse();
        if (items.length === 0) continue;
        const ids = linkRef.current?.send(
          device,
          items.map(({ id, title }) => ({ kind: 'document', documentId: id, title, auto: true })),
        );
        ids?.forEach((transferId, i) => {
          const { id, updatedAt } = items[i];
          autoPendingRef.current.set(transferId, {
            target: device.deviceId,
            id,
            version: updatedAt,
          });
        });
      }
    }, AUTO_SEND_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [autoSince, devices, documents, autoRetry]);

  const send = useCallback((device: OnlineDevice, items: TransferItem[]) => {
    latest.current.flushOpenDocument();
    linkRef.current?.send(device, items);
  }, []);

  const setAutoSend = useCallback((enabled: boolean) => {
    const since = enabled ? Date.now() : null;
    changeSettings((s) => {
      s.autoSince = since;
      // Only versions from after this moment matter from here on
      s.delivered = {};
      s.received = {};
    });
    setAutoSince(since);
  }, []);

  const retry = useCallback(() => void linkRef.current?.connect(), []);

  return { status, devices, transfers, autoSend: autoSince !== null, send, setAutoSend, retry };
}
