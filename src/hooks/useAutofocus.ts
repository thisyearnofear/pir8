'use client';

import { useEffect, useRef } from 'react';

/**
 * Client-only autofocus that never renders the `autoFocus` attribute, so
 * SSR and the hydrated DOM agree (React error #418). Focus is applied in an
 * effect after mount/visibility, which is exactly when the element exists.
 */
export function useAutofocusOnShow<T extends HTMLElement>(enabled: boolean) {
  const ref = useRef<T | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const el = ref.current;
    if (!el) return;
    const frame = requestAnimationFrame(() => {
      try {
        el.focus({ preventScroll: true });
      } catch {
        /* focus must never break the UI */
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [enabled]);

  return ref;
}
