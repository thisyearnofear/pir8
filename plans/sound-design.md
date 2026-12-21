# What a captain can hear

## Gentle mix direction

[Miniature sea](miniature-sea.md) supersedes the original full-scale battle mix. The cue table and December 21 take2 results below are the **pre-retune baseline**, not measurements of the new pass. Compare the same routes at matched device volume.

### Miniature sea review — December 21, 2026

The new mix removes the routine sub-boom, fades the shot and impact within 520 ms of each start, ducks the water by 4 dB, and bounds result samples to 2.4 seconds. A newly secured, unblocked Blackwater port rings only on settlement. Passive income stays quiet. Effects and sea settings remain independent and persisted; no slider reset is needed.

| Browser master capture | Earlier take2 integrated | New integrated | Earlier / new loudest 400 ms |
| --- | ---: | ---: | ---: |
| Desktop Blackwater, port | -16.6 LUFS | -26.4 LUFS | -9.6 / -17.6 LUFS |
| Emulated mobile Daily Storm, wreck | -17.6 LUFS | -29.5 LUFS | -11.4 / -22.4 LUFS |

Measured with FFmpeg `ebur128` on short WebM master captures, not soundtrack files or device speaker output. These runs differ in timing and the mobile deep link starts with the soft synth fallback. Both are below the initial -23 to -20 LUFS audition range. Compare at the same device volume before further adjustment; verify real Safari, quiet details on phone speakers and full ambience loops.

### Earlier implementation and baseline

The [Sonilo bank](../public/assets/audio/sonilo/AUDIO_MANIFEST.md) provides the samples;
the [Web Audio hook](../src/hooks/useSoundEffects.tsx) and the match runtime in
[src/lib/audio/engine.ts](../src/lib/audio/engine.ts) now bind them to game events.

## Implemented

- `src/lib/audio/matchCues.ts` — pure frame-diff (`matchCues(prev, next)`): sail on a
  new own move event, broadside only when attacker and target were visible before the
  shot, storm on the inactive→active edge, `denied` over `salvage` on a new own
  receipt, passive port gold silent, exactly one terminal cue (victory/defeat/draw),
  silent on absent baseline / seat or match change / turn rollback / non-active prev.
- `src/hooks/useMatchSound.ts` — mounted once in `GameShell`; builds each `SoundFrame`
  via `buildVisibilityProjection` (living ships only), rings the entry bell on a fresh
  match, keeps the sea bed on the active forecast, calls `stopMatch()` on exit,
  unmount, seat change or rematch.
- `src/lib/audio/engine.ts` — one lazy `AudioContext`; effects, sea and weapon
  (limited) buses into a master limiter then mute gain to the destination. OGG cues
  decode into a bounded cache and round-robin the two takes; a synth fallback fires
  immediately on a cold miss (no double-fire) and permanently if decoding fails.
  `ocean_calm_bed`/`ocean_storm_bed` stream through two alternating
  `HTMLAudioElement`s with ~2s crossfades near the non-seamless loop point. Gesture
  unlock (pointerdown/touchend/keydown), hidden-tab suspend, blocked-play retry on
  the next gesture, bounded voices, deterministic teardown.
- `src/lib/audio/settings.ts` — shared `useSyncExternalStore` settings:
  `pir8_muted`, `pir8_effects`, `pir8_sea`; the ledger `<details>` speaker panel
  (Volume2/VolumeX icons, mute toggle, Effects and Sea sliders) shares state with
  the header mute.
- `useSoundEffects` keeps its onboarding/header API and now applies per-cue volume.

## Blackwater cue sheet (as bound)

| Moment | Cue | What it tells the player |
| --- | --- | --- |
| Take command | `harbor_bell` over the `ocean_calm_bed` bed | The helm is yours. Bell only on fresh match entry, not each turn. |
| Fire broadside | `cannon_crack_body` + `cannon_boom_sub` at the order, `hull_impact` at `durations.select`, sea bed ducked | Order and hit are separate; both ships must have been visible before the shot. |
| Port drops from 8g to 2g | `rigging_strain`, bed crossfades to `ocean_storm_bed` | Fires on the active forecast only — never for a queued or pending request. |
| Sail | One `sail_flap` | Movement succeeded. No cue for invalid or hidden moves. |
| Collect or lose the haul | `coin_reward` for landed salvage; `hull_creak` for denied gold | Paid from the receipt, not the claim. Passive port ticks stay silent. |
| Close the log | `victory_stinger`, `defeat_stinger`, or `harbor_bell` for a draw | Plays out fully; not cancelled until exit or rematch. |

## Verification — December 21, 2026

No human listening verdict yet. A production Next.js build in Daytona drove the real controls in Chromium. The two local review recordings in `.screens/daytona/take2/` (ignored by Git) use the game's post-mute output, not a separate soundtrack. These are real-time QA captures, not frame-stepped trailers.

| Route | Tide / Reef | Captured cue | Recording |
| --- | --- | --- | --- |
| Canonical port, 1366×768 | 30 / 28 | Port ticks silent, victory stinger | `port.mp4` |
| Canonical wreck, 1366×768 | 26 / 28 | Hull creak, defeat stinger | `wreck.webm` (audio) |
| 2026-12-21 port, 390×844 | 28 / 28 | Hull creak, neutral bell | `mobile-port.webm` (audio) |
| 2026-12-21 wreck, 390×844 | 36 / 28 | Coin reward, victory stinger | `mobile-wreck.mp4` |

- All four runs switched from calm to storm, decoded 20 short samples without reported errors, copied the correct challenge link, replayed, returned to harbor and persisted mute across reload. The sampled master peak was about -1.84 dBFS on desktop and -2.15 dBFS on mobile; the post-mute sample was zero on all four runs. These are sampled peaks, not a true-peak or loudness certification.
- On desktop the two cannon layers were scheduled together and the impact 160 ms later. On a cold mobile deep link the first attack was the unlocking gesture, so it used the immediate synth fallback. Later cues used recorded samples.
- The audio cue and Blackwater suites passed on the final build. Still check a physical phone, laptop speakers, loop seams over a long match, and the balance of the first shot against weather. Mobile here means touch emulation, not a device or Safari test.
