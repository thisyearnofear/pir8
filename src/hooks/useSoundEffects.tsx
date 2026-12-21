/**
 * Sound Effects for PIR8 — onboarding/header cues.
 *
 * The old build pointed at 13 MP3s in /public/sounds that were never
 * shipped, so every action fired a silent 404. Cues are synthesized by the
 * shared runtime in lib/audio/engine (one lazy AudioContext, master limiter,
 * persisted mute/volume via lib/audio/settings). Match audio (Sonilo cues,
 * sea beds) lives in useMatchSound; this hook keeps the legacy API:
 * play(type), playSequence(types), mute/unmute/toggleMute, isMuted.
 */

'use client';

import { useCallback } from 'react';
import { playLegacy, type LegacySoundType } from '@/lib/audio/engine';
import {
  getSoundSettings,
  updateSoundSettings,
  useSoundSettings,
} from '@/lib/audio/settings';

export type SoundType = LegacySoundType;

// Volume per cue (0..1, applied on top of the effects bus gain).
const VOLUMES: Record<SoundType, number> = {
  attack: 0.8,
  hit: 0.9,
  miss: 0.55,
  collect_gold: 0.6,
  collect_crew: 0.55,
  collect_supplies: 0.55,
  ship_move: 0.35,
  territory_capture: 0.7,
  victory: 0.9,
  defeat: 0.7,
  button_click: 0.4,
  notification: 0.5,
  error: 0.6,
};

export function useSoundEffects() {
  const { muted: isMuted } = useSoundSettings();
  const isLoaded = true; // synth needs no preload

  const play = useCallback(
    (type: SoundType, overrideVolume?: number) => {
      if (isMuted) return;
      // Per-cue volume actually applies now (previously the override ratio
      // was computed and discarded).
      playLegacy(type, overrideVolume ?? VOLUMES[type] ?? 0.6);
    },
    [isMuted],
  );

  const mute = useCallback(() => updateSoundSettings({ muted: true }), []);
  const unmute = useCallback(() => updateSoundSettings({ muted: false }), []);
  const toggleMute = useCallback(
    () => updateSoundSettings({ muted: !getSoundSettings().muted }),
    [],
  );

  const playSequence = useCallback(
    (types: SoundType[], delayMs = 200) => {
      types.forEach((t, i) => {
        window.setTimeout(() => play(t), i * delayMs);
      });
    },
    [play],
  );

  return {
    play,
    playSequence,
    mute,
    unmute,
    toggleMute,
    isMuted,
    isLoaded,
    prefersReducedMotion: false,
  };
}

// Convenience component for sound provider — kept for API compatibility.
export function SoundProvider({ children }: { children: React.ReactNode }) {
  return <div className="sound-provider">{children}</div>;
}
