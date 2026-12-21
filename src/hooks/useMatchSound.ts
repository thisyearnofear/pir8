'use client';

/**
 * useMatchSound — mounts once in GameShell, above the responsive split.
 *
 * Each render derives one SoundFrame (visible ship ids, latest own event, own
 * receipt, storm flag) and diffs it through the pure matchCues layer. All
 * browser rules live in lib/audio/engine: cues are dropped until the first
 * real gesture, beds follow the active forecast, and exit/rematch/unmount
 * stop everything via stopMatch().
 */

import { useEffect, useMemo, useRef } from 'react';
import type { GameState } from '@/types/game';
import { buildVisibilityProjection } from '@/lib/visibility';
import { matchCues, type SoundFrame } from '@/lib/audio/matchCues';
import {
  attachUnlockListeners,
  playCue,
  setSea,
  stopMatch,
} from '@/lib/audio/engine';

export function useMatchSound(
  gameState: GameState | null,
  captainKey: string | undefined,
  scannedCoordinates: Set<string> | string[] | undefined,
) {
  const prevRef = useRef<SoundFrame | undefined>(undefined);

  // One AudioContext/lifecycle for the whole session; first gesture unlocks.
  // The cleanup removes the gesture/visibility listeners and stops all audio.
  useEffect(() => attachUnlockListeners(), []);

  const frame = useMemo<SoundFrame | undefined>(() => {
    if (!gameState || !captainKey) return undefined;
    const ships = gameState.players
      .flatMap((p) => p.ships)
      .filter((s) => s.health > 0);
    const visibility = buildVisibilityProjection({
      gameMap: gameState.gameMap,
      ships,
      currentPlayerPK: captainKey,
      scannedCoordinates: Array.from(scannedCoordinates ?? []),
      revealedCoordinates:
        gameState.players.find((p) => p.publicKey === captainKey)
          ?.revealedCoordinates ?? [],
      spectatorMode: 'public',
    });
    const visible = new Set(visibility.visibleShips.map((s) => s.id));
    // Require the captain's seat to exist — no frame for spectators or
    // wallets that never joined.
    const seat = gameState.players.find((p) => p.publicKey === captainKey);
    if (!seat) return undefined;
    let event: SoundFrame['event'];
    const log = gameState.eventLog ?? [];
    for (let i = log.length - 1; i >= 0; i--) {
      const e = log[i];
      if (e?.playerId === captainKey) {
        event = e;
        break;
      }
    }
    const weather = gameState.globalWeather;
    return {
      gameId: gameState.gameId,
      captain: captainKey,
      status: gameState.gameStatus,
      turn: gameState.turnNumber,
      storm: !!weather && weather.type === 'storm' && weather.duration > 0,
      event,
      blackwater: !!gameState.scenario,
      receipt: gameState.lastIncome?.[captainKey],
      winner: gameState.winner,
      visible,
    };
  }, [gameState, captainKey, scannedCoordinates]);

  useEffect(() => {
    const prev = prevRef.current;
    prevRef.current = frame;

    // Left the match entirely (or lost the captain seat): silence.
    if (!frame) {
      if (prev) stopMatch();
      return;
    }

    // Fresh match, seat change, waiting->active entry, or a rematch that
    // rolled the turn clock back: drop pending work, ring the bell once.
    const fresh =
      !prev ||
      prev.gameId !== frame.gameId ||
      prev.captain !== frame.captain ||
      (prev.status !== 'active' && frame.status === 'active') ||
      frame.turn < prev.turn;
    if (fresh) {
      stopMatch();
      if (frame.status === 'active') playCue('bell');
    }

    // Sea bed follows the active forecast; completion leaves only the
    // stinger (stopMatch is NOT called here, so it plays out).
    if (frame.status === 'active') {
      setSea(frame.storm ? 'storm' : 'calm');
    } else {
      setSea(null);
    }

    for (const cue of matchCues(fresh ? undefined : prev, frame)) {
      playCue(cue);
    }
  }, [frame]);
}
