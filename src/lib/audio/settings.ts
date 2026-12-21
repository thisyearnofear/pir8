'use client';

/**
 * Shared sound settings store — one persisted mute plus effects/sea volumes.
 * Backed by useSyncExternalStore so the header mute, onboarding sounds and the
 * in-match ledger controls all observe the same values.
 */

import { useSyncExternalStore } from 'react';

export interface SoundSettings {
  muted: boolean;
  /** 0..1 effects bus volume. */
  effects: number;
  /** 0..1 sea ambience bus volume. */
  sea: number;
}

export const MUTE_KEY = 'pir8_muted';
export const EFFECTS_KEY = 'pir8_effects';
export const SEA_KEY = 'pir8_sea';

const DEFAULTS: SoundSettings = { muted: false, effects: 1, sea: 1 };

let state: SoundSettings = DEFAULTS;
let hydrated = false;
const listeners = new Set<() => void>();

const clamp01 = (n: number) =>
  Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 1;

// Lazy hydration: read storage on first real access, never write on mount.
function hydrate() {
  if (hydrated || typeof window === 'undefined') return;
  hydrated = true;
  try {
    state = {
      muted: localStorage.getItem(MUTE_KEY) === 'true',
      effects: clamp01(parseFloat(localStorage.getItem(EFFECTS_KEY) ?? '1')),
      sea: clamp01(parseFloat(localStorage.getItem(SEA_KEY) ?? '1')),
    };
  } catch {
    /* private mode — keep defaults */
  }
}

export function getSoundSettings(): SoundSettings {
  hydrate();
  return state;
}

const serverSnapshot = () => DEFAULTS;

export function subscribeSoundSettings(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function updateSoundSettings(patch: Partial<SoundSettings>) {
  hydrate();
  state = {
    muted: patch.muted ?? state.muted,
    effects: clamp01(patch.effects ?? state.effects),
    sea: clamp01(patch.sea ?? state.sea),
  };
  try {
    localStorage.setItem(MUTE_KEY, String(state.muted));
    localStorage.setItem(EFFECTS_KEY, String(state.effects));
    localStorage.setItem(SEA_KEY, String(state.sea));
  } catch {
    /* ignore */
  }
  listeners.forEach((l) => l());
}

export function useSoundSettings(): SoundSettings {
  return useSyncExternalStore(
    subscribeSoundSettings,
    getSoundSettings,
    serverSnapshot,
  );
}
