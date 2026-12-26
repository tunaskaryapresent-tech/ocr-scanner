import { useEffect, useState } from 'react';
import type { FilterMode, ScannedPage } from '../types/ocr';
import { tidyKey } from '../engine/tidyPage';
import { generateFilterPreviews } from './documentScanner';

/** Small pictures of the page in every filter */
export function useFilterPreviews(page: ScannedPage): Partial<Record<FilterMode, string>> {
  const [filterThumbs, setFilterThumbs] = useState<Partial<Record<FilterMode, string>>>({});

  // Generate miniature filter thumbnails asynchronously AFTER canvas paints so opening Studio never lags
  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (cancelled) return;
      setFilterThumbs({});
      void generateFilterPreviews(
        page.image,
        page.options,
        (mode, dataUrl) => {
          if (!cancelled) setFilterThumbs((prev) => ({ ...prev, [mode]: dataUrl }));
        },
        () => cancelled,
      );
    }, 24);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page.id, page.options.quad, page.options.rotation, tidyKey(page.options)]);

  return filterThumbs;
}
