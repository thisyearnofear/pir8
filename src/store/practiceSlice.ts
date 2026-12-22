import { type StateCreator } from "zustand/vanilla";
import { PirateGameStore, PracticeSlice } from "./types";
import { GameAction } from "../types/game";
import { PirateGameManager } from "../lib/pirateGameEngine";
import { getVisibleCoordinates } from "../utils/helpers";
import {
  startBlackwater as dealBlackwater,
  blackwaterRivalAction,
  BLACKWATER_RNG,
} from "../lib/blackwater";
import {
  startGambit as dealGambit,
  resolveGambitRound,
  GAMBIT_TIDE,
  GAMBIT_REEF,
} from "../lib/captainsGambit";
import { encodeOrderBlob, decodeOrderBlob } from "../lib/orderBlobCodec";
import {
  ErMatchSession,
  fetchReefPublicKey,
  getOrCreatePlayerKeypair,
} from "../lib/erMatchSession";
import { BN } from "@coral-xyz/anchor";
import type { GameState } from "../types/game";

// The live ER match session for the current gambit, if any. Not store
// state — zustand must stay serializable — but keyed to it: status in the
// store is the only thing components read.
let erSession: ErMatchSession | null = null;

function gambitShipIds(state: GameState, captain: string) {
  const player = state.players.find((p) => p.publicKey === captain);
  return {
    sloop: player?.ships.find((s) => s.type === "sloop" && s.health > 0)?.id,
    frigate: player?.ships.find((s) => s.type === "frigate" && s.health > 0)?.id,
  };
}

async function sealReefRoundInBackground(session: ErMatchSession, state: GameState, round: number) {
  try {
    await fetch("/api/gambit-er/reef-seal", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        sessionId: session.sessionId.toString(),
        playerPubkey: session.player.publicKey.toBase58(),
        round,
        stateSnapshot: state,
      }),
    });
  } catch {
    // The confirm path re-posts; a missed background seal only costs latency.
  }
}

const PRACTICE_GAME_STORAGE_KEY = "pir8_practice_game_v2";
// v2 invalidates every pre-hackathon save: old shapes could resume mid-AI-turn
// with no AI tick scheduled, which reads as a frozen board.
const AMBUSH_SCRIPTED_KEY = "pir8_ambush_scripted";

// Round-2 playtest root-caused the silent Move/Attack/Claim no-ops to stale
// saves: a resumed board whose map cells don't match the engine rejects every
// action, and every rejection was swallowed without a toast. Saves that fail
// validation are discarded for a fresh chart, loudly.
let lastLoadInvalid = false;

const KNOWN_CELL_TYPES = new Set([
  "water", "island", "port", "treasure", "storm", "reef", "whirlpool",
]);

function isFiniteCoord(n: unknown): n is number {
  return typeof n === "number" && Number.isFinite(n);
}

function isUsablePracticeSave(saved: any): boolean {
  if (!isResumablePracticeGame(saved)) return false;
  const size = saved.gameMap?.size;
  const cells = saved.gameMap?.cells;
  if (!isFiniteCoord(size) || size <= 0 || !Array.isArray(cells) || cells.length !== size) return false;
  for (const row of cells) {
    if (!Array.isArray(row) || row.length !== size) return false;
    for (const cell of row) {
      if (!cell || typeof cell.type !== "string" || !KNOWN_CELL_TYPES.has(cell.type)) return false;
    }
  }
  for (const p of saved.players) {
    if (!Array.isArray(p?.ships)) return false;
    for (const s of p.ships) {
      const pos = s?.position;
      if (!pos || !isFiniteCoord(pos.x) || !isFiniteCoord(pos.y)) return false;
      if (pos.x < 0 || pos.y < 0 || pos.x >= size || pos.y >= size) return false;
    }
  }
  return true;
}

/** Engine rejections used to vanish without a trace. Now they toast. */
function noticeFailure(set: any, get: any, message: string) {
  set({ showMessage: message });
  setTimeout(() => {
    try {
      if (get().showMessage === message) set({ showMessage: null });
    } catch {
      // Store torn down mid-timeout — nothing to clear.
    }
  }, 3500);
}

/**
 * Script the unmissable first-game ambush: park an enemy on a water cell
 * adjacent to the human's lead ship so every new captain gets a real
 * ambush window on turn one. Slice-level setup only — the engine is
 * untouched. Anything unexpected means an ordinary game: callers and the
 * UI degrade gracefully when the flag is absent.
 */
function scriptAmbushSetup(gameState: any, humanPublicKey: string) {
  if (typeof window === "undefined") return;
  if (window.localStorage.getItem(AMBUSH_SCRIPTED_KEY)) return;
  const human = gameState.players.find(
    (p: any) => p.publicKey === humanPublicKey,
  );
  const ai = gameState.players.find((p: any) =>
    p.publicKey.startsWith("AI_"),
  );
  const lead = human?.ships?.[0];
  const lurker = ai?.ships?.[0];
  if (!lead || !lurker) return;
  const size = gameState.gameMap.size;
  const occupied = new Set<string>();
  gameState.players.forEach((p: any) =>
    p.ships.forEach((s: any) =>
      occupied.add(`${s.position.x},${s.position.y}`),
    ),
  );
  const deltas = [
    [1, 0], [-1, 0], [0, 1], [0, -1],
    [1, 1], [1, -1], [-1, 1], [-1, -1],
  ];
  for (const [dx, dy] of deltas) {
    const x = lead.position.x + dx;
    const y = lead.position.y + dy;
    if (x < 0 || y < 0 || x >= size || y >= size) continue;
    const cell = gameState.gameMap.cells[x]?.[y];
    if (!cell || cell.type !== "water" || occupied.has(`${x},${y}`))
      continue;
    lurker.position = { x, y };
    gameState.ambushTargetId = lurker.id;
    gameState.ambushExpiresTurn = gameState.turnNumber + 6;
    return;
  }
}

function isResumablePracticeGame(saved: any): boolean {
  return (
    !!saved &&
    saved.gameStatus === "active" &&
    Array.isArray(saved.players) &&
    saved.players.length >= 2 &&
    !!saved.gameMap &&
    typeof saved.turnNumber === "number" &&
    typeof saved.currentPlayerIndex === "number"
  );
}

const loadSavedPracticeGame = () => {
  if (typeof window === "undefined") return null;    try {
      const saved = localStorage.getItem(PRACTICE_GAME_STORAGE_KEY);
      lastLoadInvalid = false;
      if (!saved) return null;
      const parsed = JSON.parse(saved);
      if (parsed?.gameStatus === "completed") {
        localStorage.removeItem(PRACTICE_GAME_STORAGE_KEY);
        return null;
      }
      if (!isUsablePracticeSave(parsed)) {
        localStorage.removeItem(PRACTICE_GAME_STORAGE_KEY);
        lastLoadInvalid = true;
        return null;
      }
      return parsed;
  } catch (error) {
    console.error("Failed to load saved practice game:", error);
    try {
      localStorage.removeItem(PRACTICE_GAME_STORAGE_KEY);
    } catch {
      // Non-fatal.
    }
  }
  return null;
};

const savePracticeGame = (gameState: any) => {
  if (typeof window === "undefined") return;
  // Scenario runs are single-serve: never overwrite (or clear) the ordinary
  // skirmish slot with a Blackwater position.
  if (gameState?.scenario) return;
  try {
    if (gameState) {
      localStorage.setItem(PRACTICE_GAME_STORAGE_KEY, JSON.stringify(gameState));
    } else {
      localStorage.removeItem(PRACTICE_GAME_STORAGE_KEY);
    }
  } catch (error) {
    console.error("Failed to save practice game:", error);
  }
};

/** Combat variance is fixed inside a scripted scenario, free otherwise. */
function actionRng(state: any) {
  return state?.scenario ? BLACKWATER_RNG : Math.random;
}

// Scheduled AI ticks must not fire into a newer match: every entry, reset,
// and exit bumps this token, and queued callbacks compare before running.
let aiTickToken = 0;
function bumpAiTickToken() {
  aiTickToken += 1;
}
function scheduleAiTick(get: any, delayMs: number) {
  const token = aiTickToken;
  setTimeout(() => {
    if (token !== aiTickToken) return;
    get().processAITurn();
  }, delayMs);
}

export const createPracticeSlice: StateCreator<
  PirateGameStore,
  [],
  [],
  PracticeSlice
> = (set, get) => ({
  playbackSpeed: 1,
  isAIvsAIMode: false,
  currentAIReasoning: null,
  aiDecisionCallback: null,
  aiReasoningHistory: [],
  gambitStagedOrders: {},
  gambitErStatus: "off",
  gambitErReceipt: null,

  startPracticeGame: (humanPlayer, difficulty = "pirate") => {
    bumpAiTickToken();
    try {
      const savedGame = loadSavedPracticeGame();
      if (savedGame) {
        set({
          gameState: savedGame,
          gameMode: "practice",
          selectedShipId: null,
          gambitStagedOrders: {},
          scannedCoordinates: new Set(),
          scanChargesRemaining: 3,
          showMessage: "Resumed your practice battle!",
        });
        setTimeout(() => set({ showMessage: null }), 3000);
        // A save restored mid-AI-turn would otherwise sit forever: the AI
        // tick is only scheduled after a human move, never on resume.
        const helm = savedGame.players?.[savedGame.currentPlayerIndex];
        if (helm?.publicKey?.startsWith("AI_")) {
          scheduleAiTick(get, 600);
        } else {
          // Helm is already yours: restart the decision clock.
          get().startTurn();
        }
        return true;
      }

      const practiceGame = PirateGameManager.createPracticeGame(humanPlayer, difficulty);
      try {
        scriptAmbushSetup(practiceGame, humanPlayer.publicKey);
      } catch {
        // Ordinary game — the ambush is a garnish, never the meal.
      }
      savePracticeGame(practiceGame);

      const initialScanned = new Set<string>();
      const playerInGame = practiceGame.players.find((p) => p.publicKey === humanPlayer.publicKey);
      if (playerInGame) {
        playerInGame.ships.forEach((ship) => {
          getVisibleCoordinates(ship.position.x, ship.position.y).forEach((coord) =>
            initialScanned.add(coord)
          );
        });
      }

      // A discarded stale save gets a loud fresh chart, never a silent resume.
      const wasInvalid = lastLoadInvalid;
      lastLoadInvalid = false;
      set({
        gameState: practiceGame,
        gameMode: "practice",
        selectedShipId: null,
        gambitStagedOrders: {},
        scannedCoordinates: initialScanned,
        scanChargesRemaining: 3,
        showMessage: wasInvalid
          ? `🗺️ Old chart was unreadable — fresh waters drawn. Defeat ${difficulty} AI opponent!`
          : `⚔️ Practice mode started! Defeat ${difficulty} AI opponent!`,
      });
      setTimeout(() => set({ showMessage: null }), 3000);
      // Fresh chart, your helm, your clock.
      get().startTurn();
      return true;
    } catch (error) {
      console.error("Failed to start practice game:", error);
      set({ error: "Failed to start practice game" });
      return false;
    }
  },

  makePracticeMove: (shipId, toX, toY) => {
    const { gameState, gameMode, isAIvsAIMode } = get();
    // Captain's Gambit never moves through the sequential practice actions:
    // orders are staged per ship and resolve in pairs inside
    // confirmGambitOrders. A stray tap is a no-op, never a free move.
    if (gameState?.scenario?.id === "gambit") return false;
    if (
      !gameState ||
      gameMode !== "practice" ||
      isAIvsAIMode ||
      gameState.gameStatus !== "active" ||
      // Never let a human input act on the AI captain's behalf — the seat at
      // the helm must not be an AI_ key.
      gameState.players[gameState.currentPlayerIndex]?.publicKey.startsWith(
        "AI_",
      )
    )
      return false;

    const action: GameAction = {
      id: `practice_${Date.now()}`,
      gameId: gameState.gameId,
      player: gameState.players[gameState.currentPlayerIndex]?.publicKey || "",
      type: "move_ship",
      data: { shipId, toCoordinate: `${toX},${toY}` },
      timestamp: Date.now(),
    };

    const result = PirateGameManager.processTurnAction(gameState, action, actionRng(gameState));
    if (result.success) {
      const advancedState = result.updatedGameState.gameStatus === "completed"
        ? result.updatedGameState
        : PirateGameManager.advanceTurn(result.updatedGameState);
      savePracticeGame(advancedState);

      const currentScanned = new Set(get().scannedCoordinates);
      getVisibleCoordinates(toX, toY).forEach((coord) => currentScanned.add(coord));

      set({
        gameState: advancedState,
        selectedShipId: null,
        scannedCoordinates: currentScanned,
      });

      // The helm leaves: stop the decision clock until it returns.
      get().stopTurnTimer();
      if (advancedState.gameStatus !== "completed") {
        scheduleAiTick(get, 1000);
      }
      return true;
    }
    noticeFailure(set, get, result.message || "That course is blocked — try a lit cell.");
    return false;
  },

  makePracticeAttack: (shipId, targetShipId) => {
    const { gameState, gameMode, isAIvsAIMode } = get();
    // Captain's Gambit never moves through the sequential practice actions:
    // orders are staged per ship and resolve in pairs inside
    // confirmGambitOrders. A stray tap is a no-op, never a free move.
    if (gameState?.scenario?.id === "gambit") return false;
    if (
      !gameState ||
      gameMode !== "practice" ||
      isAIvsAIMode ||
      gameState.gameStatus !== "active" ||
      // Never let a human input act on the AI captain's behalf — the seat at
      // the helm must not be an AI_ key.
      gameState.players[gameState.currentPlayerIndex]?.publicKey.startsWith(
        "AI_",
      )
    )
      return false;

    const action: GameAction = {
      id: `practice_${Date.now()}`,
      gameId: gameState.gameId,
      player: gameState.players[gameState.currentPlayerIndex]?.publicKey || "",
      type: "attack",
      data: { shipId, targetShipId },
      timestamp: Date.now(),
    };

    const result = PirateGameManager.processTurnAction(gameState, action, actionRng(gameState));
    if (result.success) {
      const advancedState = result.updatedGameState.gameStatus === "completed"
        ? result.updatedGameState
        : PirateGameManager.advanceTurn(result.updatedGameState);
      const flagged = advancedState as any;
      if (flagged.ambushTargetId && targetShipId === flagged.ambushTargetId) {
        delete flagged.ambushTargetId;
        try {
          window.localStorage.setItem(AMBUSH_SCRIPTED_KEY, "true");
        } catch {
          // Non-fatal.
        }
        savePracticeGame(advancedState);
        set({
          gameState: advancedState,
          showMessage: "🐺 Ambush sprung! Masked strikes hit hardest.",
        });
        setTimeout(() => set({ showMessage: null }), 3500);
        if (advancedState.gameStatus !== "completed") {
          scheduleAiTick(get, 1000);
        }
        return true;
      }
      savePracticeGame(advancedState);
      set({ gameState: advancedState });

      get().stopTurnTimer();
      if (advancedState.gameStatus !== "completed") {
        scheduleAiTick(get, 1000);
      }
      return true;
    }
    noticeFailure(set, get, result.message || "No enemy in range — sail closer to strike.");
    return false;
  },

  makePracticeClaim: (shipId) => {
    const { gameState, gameMode, isAIvsAIMode } = get();
    // Captain's Gambit never moves through the sequential practice actions:
    // orders are staged per ship and resolve in pairs inside
    // confirmGambitOrders. A stray tap is a no-op, never a free move.
    if (gameState?.scenario?.id === "gambit") return false;
    if (
      !gameState ||
      gameMode !== "practice" ||
      isAIvsAIMode ||
      gameState.gameStatus !== "active" ||
      // Never let a human input act on the AI captain's behalf — the seat at
      // the helm must not be an AI_ key.
      gameState.players[gameState.currentPlayerIndex]?.publicKey.startsWith(
        "AI_",
      )
    )
      return false;

    // The engine claims the territory under the ship: the coordinate is not
    // optional. Sending the action without it failed every claim, silently.
    const helm = gameState.players[gameState.currentPlayerIndex];
    const claimer = helm?.ships?.find((s: any) => s.id === shipId);
    if (!claimer) {
      noticeFailure(set, get, "No ship selected to claim with.");
      return false;
    }

    const action: GameAction = {
      id: `practice_${Date.now()}`,
      gameId: gameState.gameId,
      player: helm?.publicKey || "",
      type: "claim_territory",
      data: {
        shipId,
        toCoordinate: PirateGameManager.coordinateToString(claimer.position),
      },
      timestamp: Date.now(),
    };

    const result = PirateGameManager.processTurnAction(gameState, action, actionRng(gameState));
    if (result.success) {
      const advancedState = result.updatedGameState.gameStatus === "completed"
        ? result.updatedGameState
        : PirateGameManager.advanceTurn(result.updatedGameState);
      savePracticeGame(advancedState);
      set({ gameState: advancedState });

      get().stopTurnTimer();
      if (advancedState.gameStatus !== "completed") {
        scheduleAiTick(get, 1000);
      }
      return true;
    }
    noticeFailure(set, get, result.message || "Nothing to claim here — sail onto open territory.");
    return false;
  },

  startBlackwater: (day) => {
    bumpAiTickToken();
    try {
      const scenario = dealBlackwater(day);

      // The scenario chart is fully surveyed — same chart the captains
      // would share on a challenge link. Fog stays on ordinary skirmishes.
      const initialScanned = new Set<string>(
        scenario.gameMap.cells.flat().map((cell) => cell.coordinate),
      );

      set({
        gameState: scenario,
        gameMode: "practice",
        isAIvsAIMode: false,
        // Blackwater opens unselected on purpose: round one is the console
        // broadside, and a pre-selected sloop would let a stray water tap
        // sail off-script.
        selectedShipId: null,
        gambitStagedOrders: {},
        scannedCoordinates: initialScanned,
        scanChargesRemaining: 3,
        // The ledger already carries this line — a toast would cover the
        // forecast and the R1 controls.
        showMessage: null,
      });
      get().startTurn();
      return true;
    } catch (error) {
      console.error("Failed to start Blackwater:", error);
      set({ error: "Failed to start Blackwater" });
      return false;
    }
  },

  startGambit: (opts) => {
    bumpAiTickToken();
    try {
      const scenario = dealGambit(opts);

      // The scenario chart is fully surveyed — same chart the captains
      // would share on a challenge link. Fog stays on ordinary skirmishes.
      const initialScanned = new Set<string>(
        scenario.gameMap.cells.flat().map((cell) => cell.coordinate),
      );

      // Open with the sloop selected: the console shows a real order
      // vocabulary immediately instead of an empty pick-a-ship prompt.
      const firstTideShip = scenario.players
        .find((p) => p.publicKey === GAMBIT_TIDE)
        ?.ships.find((sh) => sh.health > 0);

      set({
        gameState: scenario,
        gameMode: "practice",
        isAIvsAIMode: false,
        selectedShipId: firstTideShip?.id ?? null,
        gambitStagedOrders: {},
        scannedCoordinates: initialScanned,
        scanChargesRemaining: 3,
        // The ledger already carries this line — a toast would cover the
        // forecast and the R1 controls.
        showMessage: null,
      });
      // No startTurn, no AI tick: the gambit is not turn-based. Both
      // captains resolve together inside confirmGambitOrders, so there is
      // no decision clock and nothing ever schedules processAITurn here.

      // ER integration — fire-and-forget. While the player plans round one,
      // the browser funds its devnet key, creates + delegates the match
      // session on the Private ER and initializes the permission accounts.
      // Any failure leaves status "off" and the gambit plays exactly as it
      // always has — the chain is an upgrade, never a dependency.
      erSession = null;
      set({ gambitErStatus: "starting", gambitErReceipt: null });
      void (async () => {
        try {
          const reef = await fetchReefPublicKey();
          if (!reef) {
            set({ gambitErStatus: "unavailable" });
            return;
          }
          const player = getOrCreatePlayerKeypair();
          const sessionId = new BN(Date.now());
          const session = new ErMatchSession(player, reef, sessionId);
          const ok = await session.begin();
          if (!ok) {
            set({ gambitErStatus: "unavailable" });
            return;
          }
          // Guard: a newer gambit may have started while this one set up.
          const current = get().gameState;
          if (!current || current.scenario?.id !== "gambit" || get().gambitErStatus !== "starting") {
            return;
          }
          erSession = session;
          set({ gambitErStatus: "ready" });
          void sealReefRoundInBackground(session, current, current.turnNumber);
        } catch (error) {
          console.warn("[er-session] setup failed — playing locally:", error);
          set({ gambitErStatus: "unavailable" });
        }
      })();
      return true;
    } catch (error) {
      console.error("Failed to start Captain's Gambit:", error);
      set({ error: "Failed to start Captain's Gambit" });
      return false;
    }
  },

  stageGambitOrder: (order) => {
    const { gameState, gameMode, gambitErStatus } = get();
    if (
      !gameState ||
      gameMode !== "practice" ||
      gameState.scenario?.id !== "gambit" ||
      gameState.gameStatus !== "active" ||
      // While a round seals/reveals onchain the chart is mid-resolution —
      // staging now would mix rounds. The window is a couple of seconds.
      gambitErStatus === "sealing"
    )
      return;
    // One staged order per ship — a new choice replaces the old seal.
    set({
      gambitStagedOrders: {
        ...get().gambitStagedOrders,
        [order.shipId]: order,
      },
    });
  },

  unstageGambitOrder: (shipId) => {
    const { gameState, gameMode, gambitStagedOrders } = get();
    if (
      !gameState ||
      gameMode !== "practice" ||
      gameState.scenario?.id !== "gambit" ||
      !(shipId in gambitStagedOrders)
    )
      return;
    const next = { ...gambitStagedOrders };
    delete next[shipId];
    set({ gambitStagedOrders: next });
  },

  confirmGambitOrders: () => {
    const { gameState, gameMode, gambitStagedOrders } = get();
    if (
      !gameState ||
      gameMode !== "practice" ||
      gameState.scenario?.id !== "gambit" ||
      gameState.gameStatus !== "active"
    )
      return false;

    // Every living Tide ship needs a sealed order; a dead ship needs none.
    const tide = gameState.players.find((p) => p.publicKey === GAMBIT_TIDE);
    if (!tide) return false;
    const living = tide.ships.filter((s) => s.health > 0);
    if (living.length === 0) return false;
    if (!living.every((s) => gambitStagedOrders[s.id])) return false;

    const orders = living.map((s) => gambitStagedOrders[s.id]!);

    // Local resolution — the always-available path, and the fallback when
    // the chain is unavailable or fails mid-round.
    const resolveLocally = () => {
      const resolved = resolveGambitRound(gameState, orders);
      const nextTide = resolved.players.find((p) => p.publicKey === GAMBIT_TIDE);
      const nextShip = nextTide?.ships.find((sh) => sh.health > 0);
      set({
        gameState: resolved,
        gambitStagedOrders: {},
        selectedShipId: nextShip?.id ?? null,
      });
      return resolved;
    };

    const session = erSession;
    const erReady = session && get().gambitErStatus === "ready" && session.ready === true;

    if (!erReady) {
      try {
        // Synchronous and pure: both captains' plans, settlement, weather
        // advance and completion resolve in this one step. No turn timer,
        // no scheduling — processAITurn never runs for a gambit.
        resolveLocally();
        return true;
      } catch (error) {
        console.error("Failed to resolve the gambit round:", error);
        noticeFailure(set, get, "The orders could not be resolved — seal them again.");
        return false;
      }
    }

    // ER path: seal the player's orders inside the Private ER, wait for
    // reef's independent seal, reveal atomically, then resolve from the
    // chain transcript — not from what either side claims it sealed.
    // Resolution applies asynchronously a couple of seconds after confirm;
    // staging is blocked for the window. Any failure falls back to local
    // resolution and retires the session for this match.
    set({ gambitErStatus: "sealing" });
    const round = gameState.turnNumber;
    const tideShips = gambitShipIds(gameState, GAMBIT_TIDE);
    const reefShips = gambitShipIds(gameState, GAMBIT_REEF);

    const timeout = <T,>(promise: Promise<T>, ms: number): Promise<T> =>
      Promise.race([
        promise,
        new Promise<T>((_resolve, reject) => setTimeout(() => reject(new Error("er timeout")), ms)),
      ]);

    void (async () => {
      try {
        const blob = encodeOrderBlob(round, orders, tideShips, reefShips);
        await timeout(session.sealPlayerOrders(blob), 8000);
        // Reef seals independently via the service — usually already done in
        // the background during the player's deliberation. Idempotent re-post.
        await timeout(
          fetch("/api/gambit-er/reef-seal", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              sessionId: session.sessionId.toString(),
              playerPubkey: session.player.publicKey.toBase58(),
              round,
              stateSnapshot: gameState,
            }),
          }).then(async (r) => {
            const body = await r.json();
            if (!body?.sealed) throw new Error(body?.error || "reef seal failed");
          }),
          8000,
        );
        await timeout(session.reveal(), 8000);

        const sessionState = await timeout(session.readSession(), 6000);
        const entry = sessionState?.transcript?.[round - 1];
        if (!entry) throw new Error("transcript missing round");

        const tideFromChain = decodeOrderBlob(entry.player, tideShips, reefShips).orders;
        const reefFromChain = decodeOrderBlob(entry.reef, reefShips, tideShips).orders;

        // Resolution consumes the revealed transcript: tide plays what the
        // chain says tide sealed, reef plays what the chain says reef sealed.
        const resolved = resolveGambitRound(gameState, tideFromChain, reefFromChain);
        const nextTide = resolved.players.find((p) => p.publicKey === GAMBIT_TIDE);
        const nextShip = nextTide?.ships.find((sh) => sh.health > 0);
        set({
          gameState: resolved,
          gambitStagedOrders: {},
          selectedShipId: nextShip?.id ?? null,
          gambitErStatus: "ready",
        });

        // Chain continuation — never blocks the player.
        void (async () => {
          try {
            await session.nextRound();
            if (resolved.gameStatus === "completed") {
              await session.finalize();
              set({ gambitErReceipt: session.explorerUrl() });
            } else {
              void sealReefRoundInBackground(session, resolved, resolved.turnNumber);
            }
          } catch (error) {
            console.warn("[er-session] chain continuation failed:", error);
          }
        })();
      } catch (error) {
        console.warn("[er-session] round failed onchain — resolving locally:", error);
        try {
          resolveLocally();
        } catch (inner) {
          console.error("Failed to resolve the gambit round:", inner);
          noticeFailure(set, get, "The orders could not be resolved — seal them again.");
        }
        erSession = null;
        set({ gambitErStatus: "off" });
      }
    })();
    return true;
  },

  makePracticeIntercept: (shipId, coordinate) => {
    const { gameState, gameMode, isAIvsAIMode } = get();
    // Captain's Gambit never moves through the sequential practice actions:
    // orders are staged per ship and resolve in pairs inside
    // confirmGambitOrders. A stray tap is a no-op, never a free move.
    if (gameState?.scenario?.id === "gambit") return false;
    if (
      !gameState ||
      gameMode !== "practice" ||
      isAIvsAIMode ||
      gameState.gameStatus !== "active" ||
      // Never let a human input act on the AI captain's behalf — the seat at
      // the helm must not be an AI_ key.
      gameState.players[gameState.currentPlayerIndex]?.publicKey.startsWith(
        "AI_",
      )
    )
      return false;

    const action: GameAction = {
      id: `practice_${Date.now()}`,
      gameId: gameState.gameId,
      player: gameState.players[gameState.currentPlayerIndex]?.publicKey || "",
      type: "intercept_route",
      data: { shipId, toCoordinate: coordinate },
      timestamp: Date.now(),
    };

    const result = PirateGameManager.processTurnAction(
      gameState,
      action,
      actionRng(gameState),
    );
    if (result.success) {
      const advancedState =
        result.updatedGameState.gameStatus === "completed"
          ? result.updatedGameState
          : PirateGameManager.advanceTurn(result.updatedGameState);
      savePracticeGame(advancedState);
      set({ gameState: advancedState, selectedShipId: null });

      get().stopTurnTimer();
      if (advancedState.gameStatus !== "completed") {
        scheduleAiTick(get, 1000);
      }
      return true;
    }
    noticeFailure(
      set,
      get,
      result.message || "No route in reach of that frigate.",
    );
    return false;
  },

  passPracticeTurn: () => {
    const { gameState, gameMode, isAIvsAIMode } = get();
    // Captain's Gambit never moves through the sequential practice actions:
    // orders are staged per ship and resolve in pairs inside
    // confirmGambitOrders. A stray tap is a no-op, never a free move.
    if (gameState?.scenario?.id === "gambit") return false;
    if (
      !gameState ||
      gameMode !== "practice" ||
      isAIvsAIMode ||
      gameState.gameStatus !== "active" ||
      // Never let a human input act on the AI captain's behalf — the seat at
      // the helm must not be an AI_ key.
      gameState.players[gameState.currentPlayerIndex]?.publicKey.startsWith(
        "AI_",
      )
    )
      return false;

    const currentPlayer = gameState.players[gameState.currentPlayerIndex];
    if (!currentPlayer || currentPlayer.publicKey.startsWith("AI_")) return false;

    const advancedState = PirateGameManager.advanceTurn(gameState);
    savePracticeGame(advancedState);

    set({
      gameState: advancedState,
      selectedShipId: null,
    });

    get().stopTurnTimer();
    if (advancedState.gameStatus !== "completed") {
      scheduleAiTick(get, 1000);
    }
    return true;
  },

  processAITurn: () => {
    const {
      gameState,
      gameMode,
      isAIvsAIMode,
      playbackSpeed,
      aiDecisionCallback,
    } = get();

    if (!gameState || gameMode !== "practice" || gameState.gameStatus === "completed") return;

    // Captain's Gambit is never turn-based: resolution is synchronous inside
    // confirmGambitOrders and nothing schedules ticks for it. This guard is
    // defense in depth — a stray queued tick must die here, not act.
    if (gameState.scenario?.id === "gambit") return;

    // Quiet expiry for a missed ambush window — the trail goes cold.
    const flagged = gameState as any;
    if (
      flagged?.ambushTargetId &&
      typeof flagged.ambushExpiresTurn === "number" &&
      gameState &&
      gameState.turnNumber > flagged.ambushExpiresTurn
    ) {
      delete flagged.ambushTargetId;
      try {
        window.localStorage.setItem(AMBUSH_SCRIPTED_KEY, "true");
      } catch {
        // Non-fatal.
      }
      savePracticeGame(gameState);
      set({ gameState: { ...gameState } });
    }
    if (!gameState || gameMode !== "practice") return;

    const currentPlayer = gameState.players[gameState.currentPlayerIndex];
    if (!currentPlayer?.publicKey.startsWith("AI_")) return;

    if (isAIvsAIMode && aiDecisionCallback) {
      const decision = PirateGameManager.generateAIDecision(gameState, currentPlayer);
      aiDecisionCallback(decision.reasoning);

      const recordReasoning = (reasoning: typeof decision.reasoning) => {
        const prevHistory = get().aiReasoningHistory || [];
        const newHistory = [reasoning, ...prevHistory].slice(0, 20);
        set({
          currentAIReasoning: reasoning,
          aiReasoningHistory: newHistory,
        });
      };

      if (decision.action) {
        const result = PirateGameManager.processTurnAction(gameState, decision.action);
        if (result.success) {
          const advancedState = result.updatedGameState.gameStatus === "completed"
            ? result.updatedGameState
            : PirateGameManager.advanceTurn(result.updatedGameState);
          const newState = {
            ...advancedState,
            players: advancedState.players.map((p) => ({
              ...p,
              ships: [...p.ships],
            })),
          };

          const prevHistory = get().aiReasoningHistory || [];
          const newHistory = [decision.reasoning, ...prevHistory].slice(0, 20);
          set({
            gameState: newState,
            currentAIReasoning: decision.reasoning,
            aiReasoningHistory: newHistory,
          });

          if (newState.gameStatus === "completed") {
            const winner = newState.players.find((p) => p.publicKey === newState.winner);
            set({
              showMessage: winner
                ? `🏆 ${winner.username || "AI"} wins the battle!`
                : "🏴‍☠️ Battle concluded!",
            });
            return;
          }

          const nextPlayer = newState.players[newState.currentPlayerIndex];
          if (nextPlayer?.publicKey.startsWith("AI_")) {
            const adjustedDelay = 2000 / playbackSpeed;
            scheduleAiTick(get, adjustedDelay);
          }
        } else {
          const advancedState = PirateGameManager.advanceTurn(gameState);
          set({ gameState: advancedState });
          recordReasoning(decision.reasoning);
          scheduleAiTick(get, 1000 / playbackSpeed);
        }
      } else {
        const advancedState = PirateGameManager.advanceTurn(gameState);
        set({ gameState: advancedState });
        recordReasoning(decision.reasoning);
        scheduleAiTick(get, 1000 / playbackSpeed);
      }
    } else if (gameState.scenario?.id === "blackwater") {
      // Scripted scenario rival: deterministic policy, not generic AI. The
      // round-3 intercept is a simulated order inside practice only.
      const order = blackwaterRivalAction(gameState);
      let updatedState = gameState;
      if (order) {
        const result = PirateGameManager.processTurnAction(
          gameState,
          order,
          actionRng(gameState),
        );
        // Pass on an invalid scripted order rather than crashing.
        if (result.success) updatedState = result.updatedGameState;
      }
      updatedState = PirateGameManager.advanceTurn(updatedState);

      set({
        gameState: {
          ...updatedState,
          players: updatedState.players.map((p) => ({
            ...p,
            ships: [...p.ships],
          })),
        },
      });

      if (updatedState.gameStatus !== "completed") {
        const nextPlayer = updatedState.players[updatedState.currentPlayerIndex];
        if (nextPlayer?.publicKey.startsWith("AI_")) {
          scheduleAiTick(get, 1500 / playbackSpeed);
        } else {
          get().startTurn();
        }
      }
      return;
    } else {
      // Record the AI's reasoning for the Thought Stream panel even in
      // single-player practice: processAITurn alone discards it.
      const decision = PirateGameManager.generateAIDecision(gameState, currentPlayer);
      const updatedState = decision.action
        ? (() => {
            const result = PirateGameManager.processTurnAction(gameState, decision.action);
            if (!result.success) return PirateGameManager.advanceTurn(gameState);
            return result.updatedGameState.gameStatus === "completed"
              ? result.updatedGameState
              : PirateGameManager.advanceTurn(result.updatedGameState);
          })()
        : PirateGameManager.advanceTurn(gameState);
      if (!isAIvsAIMode) savePracticeGame(updatedState);

      const newState = {
        ...updatedState,
        players: updatedState.players.map((p) => ({
          ...p,
          ships: [...p.ships],
        })),
      };

      const prevHistory = get().aiReasoningHistory || [];
      const newHistory = [decision.reasoning, ...prevHistory].slice(0, 20);
      set({
        gameState: newState,
        currentAIReasoning: decision.reasoning,
        aiReasoningHistory: newHistory,
      });

      if (newState.gameStatus === "completed") {
        const winner = newState.players.find((p) => p.publicKey === newState.winner);
        set({
          showMessage: winner
            ? `🏆 ${winner.username || "AI"} wins the battle!`
            : "🏴‍☠️ Battle concluded!",
        });
        return;
      }

      const nextPlayer = newState.players[newState.currentPlayerIndex];
      if (nextPlayer?.publicKey.startsWith("AI_")) {
        const baseDelay = isAIvsAIMode ? 800 : 1500;
        const adjustedDelay = baseDelay / playbackSpeed;
        scheduleAiTick(get, adjustedDelay);
      } else if (!isAIvsAIMode) {
        // Helm is yours again in a skirmish: restart the decision clock so
        // the speed bonus is measured, not stuck at 00s.
        get().startTurn();
      }
    }
  },

  exitPracticeMode: () => {
    bumpAiTickToken();
    if (!get().gameState?.scenario) savePracticeGame(null);
    get().stopTurnTimer();
    set({
      gameState: null,
      gameMode: "on-chain",
      selectedShipId: null,
      gambitStagedOrders: {},
      scannedCoordinates: new Set(),
      scanChargesRemaining: 3,
      isAIvsAIMode: false,
      playbackSpeed: 1,
      showMessage: "Practice session ended. Ready for real battles!",
    });
    setTimeout(() => set({ showMessage: null }), 3000);
  },

  startAIvsAIGame: (difficulty1, difficulty2, speed = 1) => {
    bumpAiTickToken();
    try {
      const aiPlayer1 = PirateGameManager.createAIPlayer("demo", difficulty1);
      const aiPlayer2 = PirateGameManager.createAIPlayer("demo", difficulty2);

      [aiPlayer1, aiPlayer2].forEach((player) => {
        player.ships = player.ships || [];
        player.controlledTerritories = player.controlledTerritories || [];
        player.scannedCoordinates = player.scannedCoordinates || [];
      });

      const demoGame = PirateGameManager.createNewGame([aiPlayer1, aiPlayer2], `ai_demo_${Date.now()}`);

      const activeGame: any = {
        ...demoGame,
        gameStatus: "active",
        players: demoGame.players.map((player) => ({
          ...player,
          ships: player.ships || [],
          controlledTerritories: player.controlledTerritories || [],
          scannedCoordinates: player.scannedCoordinates || [],
        })),
        pendingActions: demoGame.pendingActions || [],
        eventLog: demoGame.eventLog || [],
      };

      // No human helm in a demo: make sure no decision clock is ticking.
      get().stopTurnTimer();
      set({
        gameState: activeGame,
        gameMode: "practice",
        isAIvsAIMode: true,
        playbackSpeed: speed,
        selectedShipId: null,
        gambitStagedOrders: {},
        scannedCoordinates: new Set(),
        scanChargesRemaining: 3,
        showMessage: `⚔️ AI Battle: ${difficulty1} vs ${difficulty2}!`,
        aiReasoningHistory: [],
      });

      setTimeout(() => set({ showMessage: null }), 3000);
      scheduleAiTick(get, 1000);

      return true;
    } catch (error) {
      console.error("Failed to start AI vs AI game:", error);
      set({ error: "Failed to start AI vs AI game" });
      return false;
    }
  },

  setPlaybackSpeed: (speed) => set({ playbackSpeed: Math.max(0.5, Math.min(8, speed)) }),
  getPlaybackSpeed: () => get().playbackSpeed,
  setAIDecisionCallback: (callback) => set({ aiDecisionCallback: callback }),
});
