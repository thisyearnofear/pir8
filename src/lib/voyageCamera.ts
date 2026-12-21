'use client';

/**
 * Shared camera-mode store — how the living miniature sea is framed.
 * Same useSyncExternalStore pattern as src/lib/audio/settings.ts so the
 * logbook select, the harbor menu and PirateMap all observe one value.
 *
 * Modes:
 *  - 'cinematic' — strategic pitched view + the Blackwater camera shot
 *  - 'balanced'  — pitched view, briefer shot focus
 *  - 'tactical'  — flat orthographic top-down, no shot
 *
 * `pir8_seen_broadside` is only recorded once a cinematic shot has actually
 * begun on screen; it flips the *default* for later voyages, never mid-shot.
 */

import { useSyncExternalStore } from 'react';

export type CameraMode = 'cinematic' | 'balanced' | 'tactical';

export const CAMERA_KEY = 'pir8_camera';
export const SEEN_BROADSIDE_KEY = 'pir8_seen_broadside';

/** null = no explicit preference stored yet */
let chosen: CameraMode | null = null;
let seen = false;
let hydrated = false;
const listeners = new Set<() => void>();

function hydrate() {
  if (hydrated || typeof window === 'undefined') return;
  hydrated = true;
  try {
    const stored = localStorage.getItem(CAMERA_KEY);
    if (stored === 'cinematic' || stored === 'balanced' || stored === 'tactical') {
      chosen = stored;
    }
    seen = localStorage.getItem(SEEN_BROADSIDE_KEY) === '1';
  } catch {
    /* private mode — keep defaults */
  }
}

const emit = () => listeners.forEach((l) => l());

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/**
 * The effective camera mode. Without an explicit choice the first Blackwater
 * voyage opens cinematic; once a broadside has been seen the default relaxes
 * to balanced. Non-scenario boards default balanced.
 */
export function useCameraMode(scenario = true): CameraMode {
  return useSyncExternalStore(
    subscribe,
    () => {
      hydrate();
      return chosen ?? (scenario && !seen ? 'cinematic' : 'balanced');
    },
    () => 'balanced' as CameraMode,
  );
}

export function setCameraMode(next: CameraMode) {
  chosen = next;
  try {
    localStorage.setItem(CAMERA_KEY, next);
  } catch {
    /* private mode — the in-memory choice still wins this session */
  }
  emit();
}

/** Record only after a cinematic shot has visibly started. */
export function markBroadsideSeen() {
  if (seen) return;
  seen = true;
  try {
    localStorage.setItem(SEEN_BROADSIDE_KEY, '1');
  } catch {
    /* private mode */
  }
  emit();
}
