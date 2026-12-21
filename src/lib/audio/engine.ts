'use client';

/**
 * Match audio runtime (plans/sound-design.md).
 *
 * One lazy AudioContext. Signal graph:
 *   sample/synth voices -> effectsGain ─┐
 *   weapon voices      -> weaponGain -> weaponLimiter ┤
 *   sea bed elements   -> seaGain ──────┤
 *                                      masterGain (headroom) -> limiter -> muteGain -> destination
 *
 * Sonilo OGG cues are decoded once into a bounded cache and round-robined per
 * event name; a short synth fallback fires immediately on a cold miss so the
 * first gesture is never silent. Long sea beds stream through
 * HTMLAudioElement + MediaElementSource and crossfade their non-seamless ends
 * by alternating two takes.
 */

import { durations } from '@/lib/motion';
import type { MatchCue } from './matchCues';
import { getSoundSettings, subscribeSoundSettings } from './settings';

export type AnyCue = MatchCue | 'bell';

export type LegacySoundType =
  | 'attack'
  | 'hit'
  | 'miss'
  | 'collect_gold'
  | 'collect_crew'
  | 'collect_supplies'
  | 'ship_move'
  | 'territory_capture'
  | 'victory'
  | 'defeat'
  | 'button_click'
  | 'notification'
  | 'error';

const url = (name: string, take: number) =>
  `/assets/audio/sonilo/${name.endsWith('_stinger') ? 'music' : 'sfx'}/${name}/${name}_g1v${take}.ogg`;

const TAKES = [1, 2];
const MAX_VOICES = 16;
const MAX_CACHE = 24;
const BED_FADE_S = 2;
const RETIRE_S = 1.4;
const MASTER_HEADROOM = 0.9;
// Sea beds sit well under the cues — water is quieter than the fleet.
const BED_LEVEL = 0.24;

// cue -> sonilo event names (first takes in rotation order)
const CUE_PARTS: Record<AnyCue, Array<{ name: string; bus: 'fx' | 'weapon'; gain: number; at?: number }>> = {
  broadside: [
    { name: 'cannon_crack_body', bus: 'weapon', gain: 0.31 },
    { name: 'hull_impact', bus: 'weapon', gain: 0.24, at: durations.select / 1000 },
  ],
  sail: [{ name: 'sail_flap', bus: 'fx', gain: 0.23 }],
  storm: [{ name: 'rigging_strain', bus: 'fx', gain: 0.23 }],
  salvage: [{ name: 'coin_reward', bus: 'fx', gain: 0.3 }],
  denied: [{ name: 'hull_creak', bus: 'fx', gain: 0.26 }],
  victory: [{ name: 'victory_stinger', bus: 'fx', gain: 0.39 }],
  defeat: [{ name: 'defeat_stinger', bus: 'fx', gain: 0.39 }],
  draw: [{ name: 'harbor_bell', bus: 'fx', gain: 0.24 }],
  bell: [{ name: 'harbor_bell', bus: 'fx', gain: 0.23 }],
  port: [{ name: 'harbor_bell', bus: 'fx', gain: 0.23 }],
};

// Cues the first match is most likely to reach: combat parts plus bell,
// storm strain, salvage, denial and both stingers.
const WARM_NAMES = [
  'cannon_crack_body',
  'hull_impact',
  'sail_flap',
  'harbor_bell',
  'rigging_strain',
  'hull_creak',
  'coin_reward',
  'victory_stinger',
  'defeat_stinger',
];

interface Graph {
  ctx: AudioContext;
  master: GainNode;
  limiter: DynamicsCompressorNode;
  mute: GainNode;
  effects: GainNode;
  sea: GainNode;
  /** Post-sea bus the broadside ducks without touching per-element gains. */
  duck: GainNode;
  weapon: GainNode;
  weaponLimiter: DynamicsCompressorNode;
}

let graph: Graph | null = null;
let unlocked = false;
let pendingSea: 'calm' | 'storm' | null = null;
let listenersAttached = false;

const buffers = new Map<string, AudioBuffer[] | 'pending' | 'failed'>();
const takeCursor = new Map<string, number>();
const voices = new Set<AudioScheduledSourceNode>();
const pendingTimers = new Set<ReturnType<typeof setTimeout>>();

function ensureGraph(): Graph | null {
  if (typeof window === 'undefined') return null;
  if (graph) return graph;
  try {
    const AC =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AC) return null;
    const actx = new AC();

    const mute = actx.createGain();
    mute.connect(actx.destination);

    const limiter = actx.createDynamicsCompressor();
    limiter.threshold.value = -6;
    limiter.knee.value = 4;
    limiter.ratio.value = 12;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.24;
    limiter.connect(mute);

    const master = actx.createGain();
    master.gain.value = MASTER_HEADROOM;
    master.connect(limiter);

    const effects = actx.createGain();
    effects.connect(master);

    // Sea feeds a dedicated duck bus: the broadside dips the whole ambience
    // without squaring the per-element crossfade gains.
    const duck = actx.createGain();
    duck.connect(master);
    const sea = actx.createGain();
    sea.connect(duck);

    const weaponLimiter = actx.createDynamicsCompressor();
    weaponLimiter.threshold.value = -9;
    weaponLimiter.knee.value = 3;
    weaponLimiter.ratio.value = 16;
    weaponLimiter.attack.value = 0.002;
    weaponLimiter.release.value = 0.18;
    // Weapons ride the effects bus: the Effects slider controls the broadside.
    weaponLimiter.connect(effects);

    const weapon = actx.createGain();
    weapon.gain.value = 0.9;
    weapon.connect(weaponLimiter);

    graph = { ctx: actx, master, limiter, mute, effects, sea, duck, weapon, weaponLimiter };
    applySettings();
    if (actx.state === 'suspended') void actx.resume().catch(() => {});
    return graph;
  } catch {
    return null;
  }
}

function applySettings() {
  // Unmuting before the graph exists (e.g. first gesture happened while
  // muted): let unlock() build it so the pending bed can start.
  if (!graph && unlocked && pendingSea && !getSoundSettings().muted) {
    unlock();
    return;
  }
  if (!graph) return;
  const s = getSoundSettings();
  const t = graph.ctx.currentTime;
  graph.mute.gain.setTargetAtTime(s.muted ? 0 : 1, t, 0.02);
  graph.effects.gain.setTargetAtTime(s.effects, t, 0.02);
  graph.sea.gain.setTargetAtTime(s.sea * (s.muted ? 0 : 1), t, 0.02);
  if (s.muted) {
    pauseBed();
  } else if (unlocked && pendingSea) {
    // Unmuting starts the pending bed fresh — not just resuming a stale one.
    maybeWarm();
    startBed(pendingSea);
  }
}

if (typeof window !== 'undefined') {
  subscribeSoundSettings(applySettings);
}

// ---------------------------------------------------------------- synth voices

interface ToneOpts {
  freq: number;
  freqEnd?: number;
  type?: OscillatorType;
  dur?: number;
  gain?: number;
  at?: number;
  scale?: number;
  bus?: 'fx' | 'weapon';
}

function tone(o: ToneOpts) {
  const g = ensureGraph();
  if (!g || voices.size >= MAX_VOICES) return;
  const t0 = g.ctx.currentTime + (o.at ?? 0);
  const osc = g.ctx.createOscillator();
  const env = g.ctx.createGain();
  osc.type = o.type ?? 'sine';
  osc.frequency.setValueAtTime(Math.max(20, o.freq), t0);
  if (o.freqEnd) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.freqEnd), t0 + (o.dur ?? 0.2));
  }
  const peak = (o.gain ?? 0.5) * (o.scale ?? 1);
  env.gain.setValueAtTime(0.0001, t0);
  env.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t0 + 0.012);
  env.gain.exponentialRampToValueAtTime(0.0001, t0 + (o.dur ?? 0.2));
  osc.connect(env).connect(o.bus === 'weapon' ? g.weapon : g.effects);
  voices.add(osc);
  osc.onended = () => voices.delete(osc);
  osc.start(t0);
  osc.stop(t0 + (o.dur ?? 0.2) + 0.05);
}

interface NoiseOpts {
  dur?: number;
  gain?: number;
  at?: number;
  filter?: BiquadFilterType;
  freq?: number;
  freqEnd?: number;
  q?: number;
  scale?: number;
  bus?: 'fx' | 'weapon';
}

function noise(o: NoiseOpts) {
  const g = ensureGraph();
  if (!g || voices.size >= MAX_VOICES) return;
  const t0 = g.ctx.currentTime + (o.at ?? 0);
  const dur = o.dur ?? 0.3;
  const len = Math.max(1, Math.floor(g.ctx.sampleRate * dur));
  const buf = g.ctx.createBuffer(1, len, g.ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  const src = g.ctx.createBufferSource();
  src.buffer = buf;
  const f = g.ctx.createBiquadFilter();
  f.type = o.filter ?? 'lowpass';
  f.frequency.setValueAtTime(o.freq ?? 800, t0);
  if (o.freqEnd) f.frequency.exponentialRampToValueAtTime(o.freqEnd, t0 + dur);
  f.Q.value = o.q ?? 0.8;
  const env = g.ctx.createGain();
  const peak = (o.gain ?? 0.5) * (o.scale ?? 1);
  env.gain.setValueAtTime(0.0001, t0);
  env.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t0 + 0.015);
  env.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  src.connect(f).connect(env).connect(o.bus === 'weapon' ? g.weapon : g.effects);
  voices.add(src);
  src.onended = () => voices.delete(src);
  src.start(t0);
  src.stop(t0 + dur + 0.05);
}

function synthCue(cue: AnyCue) {
  switch (cue) {
    case 'broadside':
      // One round, wooden pop — no sub-boom at model scale.
      tone({ freq: 220, freqEnd: 90, type: 'triangle', dur: 0.22, gain: 0.4, bus: 'weapon' });
      noise({ dur: 0.14, gain: 0.22, filter: 'lowpass', freq: 2400, freqEnd: 480, bus: 'weapon' });
      break;
    case 'sail':
      noise({ dur: 0.3, gain: 0.11, filter: 'lowpass', freq: 700, freqEnd: 300 });
      tone({ freq: 220, freqEnd: 140, type: 'sine', dur: 0.18, gain: 0.1 });
      break;
    case 'storm':
      noise({ dur: 0.7, gain: 0.15, filter: 'bandpass', freq: 500, freqEnd: 1400, q: 1.1 });
      tone({ freq: 140, freqEnd: 90, type: 'sine', dur: 0.5, gain: 0.12 });
      break;
    case 'salvage':
      tone({ freq: 1320, type: 'triangle', dur: 0.12, gain: 0.2 });
      tone({ freq: 1760, type: 'triangle', dur: 0.22, gain: 0.2, at: 0.09 });
      break;
    case 'denied':
      tone({ freq: 90, freqEnd: 55, type: 'sine', dur: 0.3, gain: 0.25 });
      noise({ dur: 0.2, gain: 0.09, filter: 'lowpass', freq: 500 });
      break;
    case 'victory':
      [523, 659, 784, 1047].forEach((f, i) =>
        tone({ freq: f, type: 'triangle', dur: 0.3, gain: 0.21, at: i * 0.13 }),
      );
      tone({ freq: 1319, type: 'triangle', dur: 0.5, gain: 0.2, at: 0.52 });
      break;
    case 'defeat':
      [392, 330, 262, 196].forEach((f, i) =>
        tone({ freq: f, type: 'sine', dur: 0.32, gain: 0.21, at: i * 0.16 }),
      );
      break;
    case 'draw':
    case 'bell':
      tone({ freq: 660, type: 'sine', dur: 0.4, gain: 0.2 });
      tone({ freq: 660, type: 'sine', dur: 0.5, gain: 0.16, at: 0.45 });
      break;
    case 'port':
      // Small bell: a single soft strike for a secured port.
      tone({ freq: 660, type: 'sine', dur: 0.35, gain: 0.18 });
      break;
  }
}

/** Legacy onboarding/header cues — same buses, per-cue volume applied. */
export function playLegacy(type: LegacySoundType, volume: number) {
  if (typeof window === 'undefined' || getSoundSettings().muted) return;
  unlocked = true; // legacy cues only ever fire from real UI gestures
  try {
    const scale = volume * 0.5;
    switch (type) {
      case 'attack':
        tone({ freq: 160, freqEnd: 38, type: 'sine', dur: 0.4, gain: 0.9, scale });
        noise({ dur: 0.25, gain: 0.5, filter: 'lowpass', freq: 2600, freqEnd: 220, scale });
        break;
      case 'hit':
        tone({ freq: 110, freqEnd: 30, type: 'sine', dur: 0.55, gain: 0.9, scale });
        noise({ dur: 0.5, gain: 0.55, filter: 'lowpass', freq: 3200, freqEnd: 140, scale });
        break;
      case 'miss':
        noise({ dur: 0.35, gain: 0.4, filter: 'bandpass', freq: 2800, freqEnd: 900, q: 1.2, scale });
        tone({ freq: 420, freqEnd: 180, type: 'sine', dur: 0.2, gain: 0.18, scale });
        break;
      case 'collect_gold':
        tone({ freq: 1320, type: 'triangle', dur: 0.12, gain: 0.4, scale });
        tone({ freq: 1760, type: 'triangle', dur: 0.22, gain: 0.4, at: 0.09, scale });
        break;
      case 'collect_crew':
        tone({ freq: 523, type: 'triangle', dur: 0.14, gain: 0.38, scale });
        tone({ freq: 659, type: 'triangle', dur: 0.2, gain: 0.38, at: 0.1, scale });
        break;
      case 'collect_supplies':
        tone({ freq: 392, type: 'triangle', dur: 0.14, gain: 0.36, scale });
        tone({ freq: 523, type: 'triangle', dur: 0.2, gain: 0.36, at: 0.1, scale });
        break;
      case 'ship_move':
        noise({ dur: 0.3, gain: 0.22, filter: 'lowpass', freq: 700, freqEnd: 300, scale });
        tone({ freq: 220, freqEnd: 140, type: 'sine', dur: 0.18, gain: 0.2, scale });
        break;
      case 'territory_capture':
        tone({ freq: 90, freqEnd: 55, type: 'sine', dur: 0.22, gain: 0.7, scale });
        tone({ freq: 523, type: 'triangle', dur: 0.16, gain: 0.35, at: 0.12, scale });
        tone({ freq: 784, type: 'triangle', dur: 0.28, gain: 0.35, at: 0.22, scale });
        break;
      case 'victory':
        [523, 659, 784, 1047].forEach((f, i) =>
          tone({ freq: f, type: 'triangle', dur: 0.3, gain: 0.42, at: i * 0.13, scale }),
        );
        tone({ freq: 1319, type: 'triangle', dur: 0.5, gain: 0.4, at: 0.52, scale });
        break;
      case 'defeat':
        [392, 330, 262, 196].forEach((f, i) =>
          tone({ freq: f, type: 'sine', dur: 0.32, gain: 0.42, at: i * 0.16, scale }),
        );
        break;
      case 'button_click':
        tone({ freq: 880, freqEnd: 660, type: 'triangle', dur: 0.06, gain: 0.3, scale });
        break;
      case 'notification':
        tone({ freq: 987, type: 'sine', dur: 0.14, gain: 0.32, scale });
        tone({ freq: 1319, type: 'sine', dur: 0.2, gain: 0.28, at: 0.11, scale });
        break;
      case 'error':
        tone({ freq: 160, type: 'square', dur: 0.18, gain: 0.22, scale });
        tone({ freq: 110, type: 'square', dur: 0.24, gain: 0.22, at: 0.12, scale });
        break;
    }
  } catch {
    /* audio must never break the game */
  }
}

// ---------------------------------------------------------------- sample cache

function load(name: string) {
  const g = ensureGraph();
  if (!g) return;
  const entry = buffers.get(name);
  if (entry === 'pending' || entry === 'failed' || Array.isArray(entry)) return;
  buffers.set(name, 'pending');
  if (buffers.size > MAX_CACHE) {
    const oldest = buffers.keys().next().value;
    if (oldest && oldest !== name) buffers.delete(oldest);
  }
  Promise.all(
    TAKES.map((take) =>
      fetch(url(name, take))
        .then((r) => {
          if (!r.ok) throw new Error(`${r.status}`);
          return r.arrayBuffer();
        })
        .then((ab) => g.ctx.decodeAudioData(ab)),
    ),
  )
    .then((bufs) => {
      buffers.set(name, bufs);
      // If the cue that triggered the load is still relevant, nothing to do —
      // the next occurrence uses the cache. No retroactive double-fire.
    })
    .catch(() => {
      // Unsupported codec or offline: permanent synth fallback for this name.
      buffers.set(name, 'failed');
    });
}

function playSample(name: string, bus: 'fx' | 'weapon', gain: number, at = 0): boolean {
  const g = ensureGraph();
  if (!g) return false;
  const entry = buffers.get(name);
  if (!Array.isArray(entry) || entry.length === 0) {
    load(name);
    return false;
  }
  if (voices.size >= MAX_VOICES) return true;
  const idx = (takeCursor.get(name) ?? 0) % entry.length;
  takeCursor.set(name, idx + 1);
  const buf = entry[idx];
  if (!buf) return false;
  const src = g.ctx.createBufferSource();
  src.buffer = buf;
  src.playbackRate.value = 0.95 + Math.random() * 0.1;
  const env = g.ctx.createGain();
  // Bounded envelope: quick attack, held body, then a release inside a fixed
  // ceiling so no sample rings past its welcome (model-scale cue lengths).
  const start = g.ctx.currentTime + at;
  const length = Math.min(
    buf.duration / src.playbackRate.value,
    name.endsWith('_stinger')
      ? 2.4
      : name === 'harbor_bell'
        ? 1.1
        : name === 'rigging_strain'
          ? 1.25
          : bus === 'weapon'
            ? 0.52
            : 0.85,
  );
  env.gain.setValueAtTime(0, start);
  env.gain.linearRampToValueAtTime(gain, start + Math.min(0.012, length / 4));
  env.gain.setValueAtTime(gain, start + length * 0.55);
  env.gain.linearRampToValueAtTime(0, start + length);
  src.connect(env).connect(bus === 'weapon' ? g.weapon : g.effects);
  voices.add(src);
  src.onended = () => voices.delete(src);
  src.start(start);
  src.stop(start + length);
  return true;
}

// ------------------------------------------------------------------ sea beds

interface Bed {
  kind: 'calm' | 'storm';
  els: [HTMLAudioElement, HTMLAudioElement];
  gains: [GainNode, GainNode];
  active: 0 | 1;
  swapping: boolean;
}

let bed: Bed | null = null;
// Beds fading out after a kind change — released when the fade lands.
const retiring = new Set<Bed>();

function bedName(kind: 'calm' | 'storm') {
  return kind === 'storm' ? 'ocean_storm_bed' : 'ocean_calm_bed';
}

function releaseBed(b: Bed) {
  b.els.forEach((el) => {
    try {
      el.pause();
      el.removeAttribute('src');
      el.load();
    } catch {
      /* ignored */
    }
  });
  b.gains.forEach((gn) => {
    try {
      gn.disconnect();
    } catch {
      /* ignored */
    }
  });
}

/** Fade a bed out, then free its elements — used on calm/storm changes. */
function retireBed(b: Bed | null) {
  if (!b) return;
  retiring.add(b);
  const g = graph;
  if (g) {
    const t = g.ctx.currentTime;
    b.gains.forEach((gn) => {
      gn.gain.cancelScheduledValues(t);
      gn.gain.setTargetAtTime(0, t, RETIRE_S / 3);
    });
  }
  const timer = setTimeout(() => {
    pendingTimers.delete(timer);
    retiring.delete(b);
    releaseBed(b);
  }, RETIRE_S * 1000 + 200);
  pendingTimers.add(timer);
}

function makeBed(kind: 'calm' | 'storm'): Bed | null {
  const g = ensureGraph();
  if (!g) return null;
  try {
    const name = bedName(kind);
    const els = [new Audio(url(name, 1)), new Audio(url(name, 2))] as [
      HTMLAudioElement,
      HTMLAudioElement,
    ];
    const gains = [g.ctx.createGain(), g.ctx.createGain()] as [
      GainNode,
      GainNode,
    ];
    gains[0].gain.value = 0;
    gains[1].gain.value = 0;
    els.forEach((el, i) => {
      el.preload = 'auto';
      el.loop = false;
      const node = g.ctx.createMediaElementSource(el);
      node.connect(gains[i]!);
      gains[i]!.connect(g.sea);
    });
    const b: Bed = { kind, els, gains, active: 0, swapping: false };
    // Crossfade near the non-seamless tail into the other take.
    els.forEach((el, i) => {
      el.addEventListener('timeupdate', () => {
        if (bed !== b || b.active !== i || b.swapping) return;
        if (el.duration && el.duration - el.currentTime < BED_FADE_S + 0.25) {
          bedSwap(b);
        }
      });
      el.addEventListener('error', () => {
        /* codec/network failure — bed stays silent, cues still work */
      });
    });
    return b;
  } catch {
    return null;
  }
}

function bedSwap(b: Bed) {
  const g = graph;
  if (!g) return;
  b.swapping = true;
  const from = b.active;
  const to = (1 - from) as 0 | 1;
  const t = g.ctx.currentTime;
  try {
    b.els[to]!.currentTime = 0;
    const p = b.els[to]!.play();
    if (p) p.catch(() => (b.swapping = false));
  } catch {
    b.swapping = false;
    return;
  }
  b.gains[to]!.gain.setTargetAtTime(BED_LEVEL, t, BED_FADE_S / 3);
  b.gains[from]!.gain.setTargetAtTime(0, t, BED_FADE_S / 3);
  const timer = setTimeout(() => {
    pendingTimers.delete(timer);
    b.els[from]!.pause();
    b.active = to;
    b.swapping = false;
  }, BED_FADE_S * 1000);
  pendingTimers.add(timer);
}

function startBed(kind: 'calm' | 'storm') {
  const g = ensureGraph();
  if (!g || (typeof document !== 'undefined' && document.hidden)) return;
  if (bed && bed.kind === kind) {
    resumeBed();
    return;
  }
  // Previous forecast's bed fades away underneath the new one.
  retireBed(bed);
  bed = makeBed(kind);
  if (!bed) return;
  const t = g.ctx.currentTime;
  const el = bed.els[bed.active]!;
  el.currentTime = 0;
  try {
    const p = el.play();
    if (p) p.catch(() => { /* retried on next gesture via unlock() */ });
  } catch {
    /* ignored */
  }
  bed.gains[bed.active]!.gain.setTargetAtTime(BED_LEVEL, t, BED_FADE_S / 3);
}

function pauseBed() {
  bed?.els.forEach((el) => el.pause());
  retiring.forEach((b) => b.els.forEach((el) => el.pause()));
}

function resumeBed() {
  if (!bed || getSoundSettings().muted) return;
  if (!bed.els[bed.active]!.paused) return; // already playing
  try {
    const p = bed.els[bed.active]!.play();
    if (p) p.catch(() => {});
  } catch {
    /* ignored */
  }
}

/** Immediate silence + release (exit, rematch, unmount). */
function stopBed() {
  if (!bed) return;
  const g = graph;
  if (g) {
    bed.gains.forEach((gn) => {
      gn.gain.cancelScheduledValues(g.ctx.currentTime);
      gn.gain.value = 0;
    });
  }
  retiring.delete(bed);
  releaseBed(bed);
  bed = null;
}

// ------------------------------------------------------------------ public API

/** Decode the first match's cues once: after a gesture, with a live match,
 * unmuted and visible. Idempotent via the cache guard inside load(). */
let warmed = false;
function maybeWarm() {
  if (warmed) return;
  if (!unlocked || !pendingSea) return;
  if (getSoundSettings().muted) return;
  if (typeof document !== 'undefined' && document.hidden) return;
  warmed = true;
  WARM_NAMES.forEach(load);
}

/** Call from the first real user gesture (or attachUnlockListeners). */
export function unlock() {
  unlocked = true;
  if (getSoundSettings().muted) return;
  if (typeof document !== 'undefined' && document.hidden) return;
  const g = ensureGraph();
  if (!g) return;
  if (g.ctx.state === 'suspended') {
    g.ctx.resume().catch(() => {});
  }
  maybeWarm();
  if (pendingSea) startBed(pendingSea);
}

/**
 * Attach one-time gesture listeners for autoplay unlock plus a hidden-tab
 * suspend. Idempotent — safe to call from the hook's mount effect. Returns a
 * cleanup that removes the listeners and stops match audio.
 */
export function attachUnlockListeners(): () => void {
  if (listenersAttached || typeof window === 'undefined') {
    return () => stopMatch();
  }
  listenersAttached = true;
  const onGesture = (e?: Event) => {
    if (e && e.type === 'keydown' && (e as KeyboardEvent).repeat) return;
    unlock();
  };
  const onVisibility = () => {
    const g = graph;
    if (!g) return;
    if (document.hidden) {
      g.ctx.suspend().catch(() => {});
      pauseBed();
    } else if (unlocked && !getSoundSettings().muted) {
      g.ctx.resume().catch(() => {});
      // Re-evaluate the pending forecast — it may have changed while hidden.
      maybeWarm();
      if (pendingSea) startBed(pendingSea);
    }
  };
  window.addEventListener('pointerdown', onGesture);
  window.addEventListener('touchend', onGesture);
  window.addEventListener('keydown', onGesture);
  document.addEventListener('visibilitychange', onVisibility);
  return () => {
    listenersAttached = false;
    window.removeEventListener('pointerdown', onGesture);
    window.removeEventListener('touchend', onGesture);
    window.removeEventListener('keydown', onGesture);
    document.removeEventListener('visibilitychange', onVisibility);
    stopMatch();
  };
}

/** Set the sea bed. Safe before unlock — applied on the first gesture. */
export function setSea(kind: 'calm' | 'storm' | null) {
  pendingSea = kind;
  if (kind === null) {
    stopBed();
    return;
  }
  maybeWarm();
  if (
    !unlocked ||
    getSoundSettings().muted ||
    (typeof document !== 'undefined' && document.hidden)
  ) {
    return;
  }
  startBed(kind);
}

export function playCue(cue: AnyCue) {
  if (typeof window === 'undefined') return;
  if (!unlocked || getSoundSettings().muted) return;
  if (typeof document !== 'undefined' && document.hidden) return;
  const parts = CUE_PARTS[cue];
  if (!parts) return;
  const allReady = parts.every((p) => Array.isArray(buffers.get(p.name)));
  if (!allReady) {
    // Cold miss: immediate synth fallback (no double-fire later), and the
    // sample load below warms the cache for the next occurrence.
    parts.forEach((p) => load(p.name));
    synthCue(cue);
    if (cue === 'broadside') duckSea();
    return;
  }
  parts.forEach((p) => playSample(p.name, p.bus, p.gain, p.at));
  if (cue === 'broadside') duckSea();
}

function duckSea() {
  const g = graph;
  if (!g) return;
  const t = g.ctx.currentTime;
  g.duck.gain.cancelScheduledValues(t);
  g.duck.gain.setTargetAtTime(0.63, t, 0.05);
  g.duck.gain.setTargetAtTime(1, t + 0.5, 0.4);
}

/** Stop beds, pending fades and in-flight one-shots (exit/rematch/unmount). */
export function stopMatch() {
  pendingSea = null;
  pendingTimers.forEach((t) => clearTimeout(t));
  pendingTimers.clear();
  voices.forEach((v) => {
    try {
      v.onended = null;
      v.stop();
    } catch {
      /* already ended */
    }
  });
  voices.clear();
  stopBed();
  retiring.forEach(releaseBed);
  retiring.clear();
}
