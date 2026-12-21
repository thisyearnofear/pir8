/**
 * matchCues — pure frame-diff for match audio (plans/sound-design.md).
 *
 * Given the previous and current SoundFrame snapshots of ONE captain's seat,
 * returns the cues to play now. All gating lives here so the hook stays dumb:
 * no cues for absent/stale baselines, hidden events, or passive income.
 */

import type { GameEvent, GameState, RoundIncome } from '@/types/game';

export type MatchCue =
  | 'broadside'
  | 'sail'
  | 'storm'
  | 'salvage'
  | 'denied'
  | 'port'
  | 'victory'
  | 'defeat'
  | 'draw';

export interface SoundFrame {
  gameId: string;
  /** Public key of the captain whose seat we are listening through. */
  captain: string;
  status: GameState['gameStatus'];
  turn: number;
  /** Active (not queued) storm weather is pricing this round. */
  storm: boolean;
  /** Latest own event (playerId === captain), if any. */
  event?: GameEvent;
  /** Scripted Blackwater practice — crew yield on a receipt means a new port. */
  blackwater?: boolean;
  /** Own receipt for the latest settled round, if any. */
  receipt?: RoundIncome;
  winner?: string;
  /** Ship ids currently visible (living ships inside the visibility projection). */
  visible: Set<string>;
}

const MOVE_EVENTS = new Set(['ship_moved', 'move_executed']);

export function matchCues(
  prev: SoundFrame | undefined,
  next: SoundFrame,
): MatchCue[] {
  // No baseline, or a different match/seat: never narrate history.
  if (!prev) return [];
  if (prev.gameId !== next.gameId || prev.captain !== next.captain) return [];
  // A lower turn counter means a restart/rematch rolled the clock back.
  if (next.turn < prev.turn) return [];
  // Nothing bridges a non-active previous frame (waiting -> active is a fresh
  // entry; the entry bell is a runtime concern, not a diff cue).
  if (prev.status !== 'active') return [];

  // Completion edge: exactly one terminal cue, decided by the engine winner.
  if (next.status === 'completed') {
    if (!next.winner) return ['draw'];
    return [next.winner === next.captain ? 'victory' : 'defeat'];
  }
  if (next.status !== 'active') return [];

  const cues: MatchCue[] = [];

  // Storm became active this frame. Queued weather is not in the frame.
  if (!prev.storm && next.storm) cues.push('storm');

  // Latest own event changed: one cue per new event id.
  const event = next.event;
  if (event && event.id !== prev.event?.id && event.playerId === next.captain) {
    if (MOVE_EVENTS.has(event.type)) {
      cues.push('sail');
    } else if (event.type === 'ship_attacked') {
      const data = (event.data ?? {}) as {
        shipId?: string;
        targetShipId?: string;
      };
      // Broadside only if BOTH ships were on the chart before the shot —
      // including a target this shot destroyed. Hidden enemies stay silent.
      if (
        data.shipId &&
        data.targetShipId &&
        prev.visible.has(data.shipId) &&
        prev.visible.has(data.targetShipId)
      ) {
        cues.push('broadside');
      }
    }
  }

  // Own receipt for a newly settled round: denied haul beats salvage chime;
  // passive port gold alone stays silent. In Blackwater only, a rising crew
  // yield means the sloop just secured a port — a small bell marks it.
  const receipt = next.receipt;
  if (receipt && receipt.round !== prev.receipt?.round) {
    if (receipt.denied > 0) cues.push('denied');
    else if (receipt.salvage > 0) cues.push('salvage');
    else if (
      next.blackwater &&
      prev.receipt &&
      receipt.crew > prev.receipt.crew
    ) {
      cues.push('port');
    }
  }

  return cues;
}
