/**
 * Consolidated Game Lifecycle Hook
 * Merges: useGameJoin + useGameSync + useGameIdRecovery
 * Following: ENHANCEMENT FIRST, AGGRESSIVE CONSOLIDATION, DRY principles
 */

import { useState, useEffect, useCallback, useRef } from 'react';
import { usePirateGame, usePirateGameStore } from '@/store/gameStore';
import { useHeliusMonitor, GameEvent } from './useHeliusMonitor';
import { Player, GameState } from '@/types/game';

// =============================================================================
// TYPES
// =============================================================================

export interface GameLifecycleOptions {
  gameId?: string;
  expectedPlayerCount?: number;
  onGameIdChanged?: (newGameId: string) => void;
  enableSync?: boolean;
}

export interface GameLifecycleState {
  // Join state
  isJoining: boolean;
  joinError: string | null;

  // Sync state
  isSyncing: boolean;
  heliusConnected: boolean;
  lastSync: number;

  // Recovery state
  isRecovering: boolean;
  currentPlayerCount: number;
}

export interface GameLifecycleActions {
  joinGame: (gameId: string, player: Player) => Promise<boolean>;
  clearJoinError: () => void;
  forceSync: () => Promise<void>;
  attemptRecovery: () => Promise<void>;
}

// =============================================================================
// HELPER FUNCTIONS (extracted for testability)
// =============================================================================

async function findCorrectGameId(_expectedCount: number): Promise<string | null> {
  // Outdated logic - gameConfig no longer exists in this version of the program
  return null;
}

// =============================================================================
// CONSOLIDATED HOOK
// =============================================================================

export function useGameLifecycle(options: GameLifecycleOptions = {}): GameLifecycleState & GameLifecycleActions {
  const { gameId, expectedPlayerCount = 2, onGameIdChanged, enableSync = true } = options;

  // Get store actions
  const { joinGame: joinGameStore, setGameState, setMessage, gameState } = usePirateGame();

  // Join state
  const [isJoining, setIsJoining] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);

  // Sync state
  const [isSyncing, setIsSyncing] = useState(false);
  const [lastSync, setLastSync] = useState(0);
  const lastVersionRef = useRef<string>("");
  const syncInFlightRef = useRef(false);
  const syncTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const pollIntervalRef = useRef<NodeJS.Timeout | null>(null);

  // Recovery state
  const [isRecovering, setIsRecovering] = useState(false);

  // ===========================================================================
  // JOIN FUNCTIONALITY (from useGameJoin)
  // ===========================================================================

  const joinGame = useCallback(async (targetGameId: string, player: Player): Promise<boolean> => {
    if (!targetGameId || !targetGameId.trim()) {
      setJoinError('Game ID is required');
      return false;
    }

    try {
      setIsJoining(true);
      setJoinError(null);

      // Call the store's joinGame (local state join)
      await joinGameStore(targetGameId, player, null);

      return true;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to join game';
      setJoinError(message);
      return false;
    } finally {
      setIsJoining(false);
    }
  }, [joinGameStore]);

  const clearJoinError = useCallback(() => setJoinError(null), [setJoinError]);

  // ===========================================================================
  // SYNC FUNCTIONALITY (from useGameSync)
  // ===========================================================================

  const performSync = useCallback(async () => {
    if (!gameId || syncInFlightRef.current) return;
    // Offline practice / demo games have no on-chain account. Polling the
    // RPC for them just burns rate-limit and spams "not found" logs.
    if (gameId.startsWith("practice_") || gameId.startsWith("ai_demo_")) return;
    if (usePirateGameStore.getState().gameMode === "practice") return;

    syncInFlightRef.current = true;
    setIsSyncing(true);
    try {
      const { fetchGameStateClient } = await import('../lib/client/gameStateClient');
      const { onChainToGameState } = await import('../lib/client/typeAdapters');
      const gameIdNum = parseInt(gameId.replace(/[^\d]/g, ''), 10);
      const onChainState = await fetchGameStateClient(gameIdNum);

      if (!onChainState) return;

      // Guard against stale responses: bail if the match changed or the
      // component's gameId moved on while the fetch was in flight.
      const latest = usePirateGameStore.getState().gameState;
      if (!latest || latest.gameId !== gameId) return;
      // Ignore an outdated fetch: if local state advanced past this response
      // while it was in flight, applying it would rewind the game.
      if (latest.turnNumber > onChainState.turnNumber) return;
      // Same turn, but the fetched player index lags the store's — applying
      // it would step the active game backwards.
      if (
        latest.gameStatus === 'active' &&
        latest.turnNumber === onChainState.turnNumber &&
        onChainState.currentPlayerIndex < latest.currentPlayerIndex
      ) return;

      const newVersion = JSON.stringify([
        gameId,
        onChainState.turnNumber,
        onChainState.currentPlayerIndex,
        onChainState.weatherType,
        onChainState.weatherDuration,
        onChainState.status,
        onChainState.playerCount,
      ]);
      if (newVersion === lastVersionRef.current) {
        return; // No changes, skip update
      }

      const adapted = onChainToGameState(onChainState);
      const updatedGameState: GameState = {
        ...adapted,
        gameId: latest.gameId,
        gameMode: latest.gameMode,
        currentPhase: latest.currentPhase,
        pendingActions: latest.pendingActions,
        eventLog: latest.eventLog,
        turnTimeRemaining: latest.turnTimeRemaining,
      };

      setGameState(updatedGameState);
      // Mark the version only after adaptation + store update succeeded, so a
      // thrown adapter doesn't permanently suppress this chain state.
      lastVersionRef.current = newVersion;
      setLastSync(Date.now());
    } catch (error) {
      console.error('Sync error:', error);
    } finally {
      syncInFlightRef.current = false;
      setIsSyncing(false);
    }
  }, [gameId, setGameState]);

  // Debounced sync (500ms)
  const debouncedSync = useCallback(() => {
    if (syncTimeoutRef.current) clearTimeout(syncTimeoutRef.current);
    syncTimeoutRef.current = setTimeout(performSync, 500);
  }, [performSync]);

  const forceSync = useCallback(async () => {
    if (syncTimeoutRef.current) clearTimeout(syncTimeoutRef.current);
    await performSync();
  }, [performSync]);

  // Handle Helius events
  const handleHeliusEvent = useCallback((event: GameEvent) => {
    setMessage(`⚡ ${event.type}`);
    debouncedSync();
  }, [debouncedSync, setMessage]);

  // Set up Helius monitor (on-chain games only)
  const isOfflineGame = !!gameId && (gameId.startsWith("practice_") || gameId.startsWith("ai_demo_"));
  const { isConnected: heliusConnected } = useHeliusMonitor({
    gameId,
    onGameEvent: handleHeliusEvent,
    enabled: !!gameId && !isOfflineGame
  });

  // Set up polling fallback and initial sync
  useEffect(() => {
    if (!enableSync || !gameId) return;
    if (gameId.startsWith("practice_") || gameId.startsWith("ai_demo_")) return;
    if (usePirateGameStore.getState().gameMode === "practice") return;

    // New match: drop the previous version marker so the first fetch applies.
    lastVersionRef.current = "";

    // Initial sync
    debouncedSync();

    // Polling fallback (30 seconds)
    pollIntervalRef.current = setInterval(debouncedSync, 30000);

    return () => {
      if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
      if (syncTimeoutRef.current) clearTimeout(syncTimeoutRef.current);
    };
  }, [gameId, enableSync, debouncedSync]);

  // ===========================================================================
  // RECOVERY FUNCTIONALITY (from useGameIdRecovery)
  // ===========================================================================

  const attemptRecovery = useCallback(async () => {
    if (!gameId || expectedPlayerCount <= 1 || isRecovering) return;

    setIsRecovering(true);

    try {
      const currentState = usePirateGameStore.getState().gameState;
      if (!currentState) return;

      const currentPlayerCount = currentState.players.length;

      // Only attempt recovery if we're missing players
      if (currentPlayerCount >= expectedPlayerCount) {
        return;
      }

      // Try to find the correct game
      const correctGameId = await findCorrectGameId(expectedPlayerCount);

      if (correctGameId && correctGameId !== gameId) {
        // Update the game state with new game ID
        const updatedGameState = {
          ...currentState,
          gameId: correctGameId,
        };

        usePirateGameStore.getState().setGameState(updatedGameState);
        onGameIdChanged?.(correctGameId);

        // Trigger a page reload to fully reset the game state
        setTimeout(() => {
          window.location.reload();
        }, 1000);
      }
    } catch (error) {
      console.error('[Game Recovery] Error during recovery:', error);
    } finally {
      setIsRecovering(false);
    }
  }, [gameId, expectedPlayerCount, onGameIdChanged, isRecovering]);

  // ===========================================================================
  // RETURN CONSOLIDATED INTERFACE
  // ===========================================================================

  return {
    // State
    isJoining,
    joinError,
    isSyncing,
    heliusConnected,
    lastSync,
    isRecovering,
    currentPlayerCount: gameState?.players.length || 0,

    // Actions
    joinGame,
    clearJoinError,
    forceSync,
    attemptRecovery,
  };
}

export default useGameLifecycle;
