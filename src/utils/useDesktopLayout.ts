import { useEffect, useState } from 'react';
import { isWindowsApp } from './windowsApp';

const WIDE = '(min-width: 960px)';

/** True in KlikDo for Windows while its window has room for the desktop layout */
export function useDesktopLayout(): boolean {
  const [isDesktop, setIsDesktop] = useState(() => isWindowsApp() && window.matchMedia(WIDE).matches);

  useEffect(() => {
    if (!isWindowsApp()) return;
    const query = window.matchMedia(WIDE);
    const update = () => setIsDesktop(query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);

  return isDesktop;
}
