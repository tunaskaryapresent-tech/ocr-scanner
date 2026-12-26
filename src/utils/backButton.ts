import { useEffect, useRef } from 'react';

/**
 * Makes the phone's back button close the top-most sheet or screen instead of leaving the app.
 * One extra history entry exists while anything is open; going back consumes it.
 */
const openLayers: { close: () => void }[] = [];
let hasEntry = false;
let ownBackSteps = 0;
let syncTimer: number | null = null;

function syncHistory(): void {
  syncTimer = null;
  if (openLayers.length > 0 && !hasEntry) {
    window.history.pushState({ klikdoLayer: true }, '');
    hasEntry = true;
  } else if (openLayers.length === 0 && hasEntry) {
    hasEntry = false;
    ownBackSteps++;
    window.history.back();
  }
}

function scheduleSync(): void {
  // Waits a moment, so closing one sheet to open another does not touch the history
  if (syncTimer === null) syncTimer = window.setTimeout(syncHistory, 0);
}

if (typeof window !== 'undefined') {
  window.addEventListener('popstate', () => {
    if (ownBackSteps > 0) {
      ownBackSteps--;
      scheduleSync();
      return;
    }
    if (!hasEntry) return;
    hasEntry = false;
    openLayers[openLayers.length - 1]?.close();
    // A layer that refuses to close (still working) gets its history entry back
    window.setTimeout(scheduleSync, 50);
  });
}

export function useBackButton(isOpen: boolean, onBack: () => void): void {
  const onBackRef = useRef(onBack);
  useEffect(() => {
    onBackRef.current = onBack;
  });

  useEffect(() => {
    if (!isOpen) return;
    const layer = { close: () => onBackRef.current() };
    openLayers.push(layer);
    scheduleSync();
    return () => {
      openLayers.splice(openLayers.indexOf(layer), 1);
      scheduleSync();
    };
  }, [isOpen]);
}
