/**
 * Battle of Blackwater — a named starting position inside the normal game.
 *
 * Four rounds on a hand-drawn 10x10 chart: Tide (the human) against Reef
 * (a scripted practice rival). Same actions, same economy, same layouts as
 * any skirmish — the scenario only fixes the board, the forecast schedule
 * (trade winds, then storm), and a deterministic rival policy. The rival's
 * round-3 intercept is a *simulated* order inside practice, not confidential
 * execution; it is never written into the log or the share link ahead of
 * time.
 *
 * No store, no wallet, no network. Canonical `blackwater` day guards the
 * wreck; dated Daily Storm charts rotate the guarded route by UTC day parity.
 */

import {
  GameState,
  GameMap,
  GameAction,
  Player,
  TerritoryCell,
  TerritoryCellType,
  TERRITORY_RESOURCE_GENERATION,
} from "@/types/game";
import { PirateGameManager } from "./pirateGameEngine";
import { coordinateToString } from "./engine/utils";
import { portGold } from "./engine/weather";

export const BLACKWATER_TIDE = "Tide";
export const BLACKWATER_REEF = "AI_Reef";
export const BLACKWATER_ROUNDS = 4;
export const BLACKWATER_CANONICAL_DAY = "blackwater";

/** The two routes the scenario asks captains to weigh. */
export const BLACKWATER_WRECK = "5,4";
export const BLACKWATER_PORT = "3,3";

/** Deterministic combat variance inside the scenario — scenario only. */
export const BLACKWATER_RNG = () => 0.5;

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Strict UTC day key (YYYY-MM-DD) or the canonical sentinel. */
export function isValidBlackwaterDay(day: string): boolean {
  if (day === BLACKWATER_CANONICAL_DAY) return true;
  if (!DAY_RE.test(day)) return false;
  const d = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === day;
}

/** Today's Daily Storm key, UTC. */
export function blackwaterDayNow(): string {
  return new Date().toISOString().slice(0, 10);
}

/** Shareable replay link for a Blackwater position. */
export function blackwaterLink(day?: string): string {
  return !day || day === BLACKWATER_CANONICAL_DAY
    ? "/?voyage=blackwater"
    : `/?voyage=blackwater&day=${day}`;
}

/** Which route Reef's frigate guards. Canonical guards the wreck; dated
 *  charts rotate by the UTC day-of-month parity. */
export function blackwaterGuardedRoute(day: string): string {
  if (day === BLACKWATER_CANONICAL_DAY) return BLACKWATER_WRECK;
  const dayNum = Number(day.slice(-2));
  return dayNum % 2 === 0 ? BLACKWATER_WRECK : BLACKWATER_PORT;
}

// ---------------------------------------------------------------------------
// The chart, laid out by hand. Every route the scenario offers is open water.
// ---------------------------------------------------------------------------

const CELLS: Record<string, TerritoryCellType> = {
  // Tide's home port.
  "2,6": "port",
  // Reef's two ports.
  "7,2": "port",
  "8,4": "port",
  // The route choice: unclaimed port vs the wreck.
  "3,3": "port",
  "5,4": "treasure",
  // A second neutral wreck so territory score can never decide the match.
  "8,8": "treasure",
  // Island clusters — scenery and supply income only.
  "1,2": "island",
  "1,3": "island",
  "2,2": "island",
  "2,7": "island",
  "4,8": "island",
  "6,7": "island",
  "7,7": "island",
  "7,8": "island",
  "8,7": "island",
  // Reefs off both routes.
  "4,6": "reef",
  "6,3": "reef",
};

const CELL_OWNERS: Record<string, string> = {
  "2,6": BLACKWATER_TIDE,
  "7,2": BLACKWATER_REEF,
  "8,4": BLACKWATER_REEF,
};

const MAP_SIZE = 10;

function blackwaterMap(): GameMap {
  const cells: TerritoryCell[][] = [];
  for (let x = 0; x < MAP_SIZE; x++) {
    const column: TerritoryCell[] = [];
    for (let y = 0; y < MAP_SIZE; y++) {
      const coordinate = coordinateToString({ x, y });
      const type = CELLS[coordinate] ?? "water";
      column.push({
        coordinate,
        type,
        owner: CELL_OWNERS[coordinate] ?? null,
        resources: TERRITORY_RESOURCE_GENERATION[type],
        isContested: false,
      });
    }
    cells.push(column);
  }
  return { cells, size: MAP_SIZE };
}

function blackwaterPlayer(
  publicKey: string,
  username: string,
  fleetAnchor: { x: number; y: number },
  gold: number,
): Player {
  return {
    publicKey,
    username,
    resources: { gold, crew: 0, cannons: 0, supplies: 0, wood: 0, rum: 0 },
    ships: PirateGameManager.createStartingFleet(publicKey, fleetAnchor),
    controlledTerritories: Object.keys(CELL_OWNERS).filter(
      (c) => CELL_OWNERS[c] === publicKey,
    ),
    totalScore: 0,
    isActive: true,
    scanCharges: 5,
    scannedCoordinates: [],
    speedBonusAccumulated: 0,
    averageDecisionTimeMs: 0,
    totalMoves: 0,
    consecutiveAttacks: 0,
    lastActionWasAttack: false,
  };
}

/**
 * Deal the Blackwater opening: round 1, trade winds on the clock for one
 * more round. `day` is a UTC YYYY-MM-DD key or the canonical sentinel;
 * anything else is rejected.
 */
export function startBlackwater(day?: string): GameState {
  const resolvedDay = day ?? BLACKWATER_CANONICAL_DAY;
  if (!isValidBlackwaterDay(resolvedDay)) {
    throw new Error(`Invalid Blackwater day: ${resolvedDay}`);
  }

  const reef = blackwaterPlayer(BLACKWATER_REEF, "Reef", { x: 5, y: 4 }, 0);
  // Reef's frigate sits between the two routes, in intercept range of both.
  const reefFrigate = reef.ships.find((s) => s.type === "frigate");
  if (reefFrigate) reefFrigate.position = { x: 5, y: 3 };
  // The picket sloop on the wreck is fragile: an ordinary hit sinks it.
  const reefSloop = reef.ships.find((s) => s.type === "sloop");
  if (reefSloop) {
    reefSloop.health = 40;
    reefSloop.maxHealth = 40;
  }

  return {
    gameId: `blackwater_${resolvedDay}`,
    gameMode: "Casual",
    rulesVersion: 2,
    scenario: { id: "blackwater", day: resolvedDay, rounds: BLACKWATER_ROUNDS },
    intercepts: {},
    lastIncome: {},
    players: [
      blackwaterPlayer(BLACKWATER_TIDE, "Tide", { x: 3, y: 5 }, 12),
      reef,
    ],
    currentPlayerIndex: 0,
    gameMap: blackwaterMap(),
    gameStatus: "active",
    currentPhase: "movement",
    turnNumber: 1,
    turnTimeRemaining: 0,
    pendingActions: [],
    eventLog: [],
    globalWeather: { type: "trade_winds", duration: 1, effect: {} },
  };
}

/**
 * The scripted practice rival's order for this turn — or null to hold.
 * Reef holds every round except the third, when its frigate intercepts the
 * route guarded by the day's chart. Deterministic policy, ordinary action
 * shape; the caller passes on an invalid order.
 */
export function blackwaterRivalAction(state: GameState): GameAction | null {
  if (state.scenario?.id !== "blackwater") return null;
  const reef = state.players[state.currentPlayerIndex];
  if (!reef || reef.publicKey !== BLACKWATER_REEF) return null;
  if (state.turnNumber !== 3) return null;

  const frigate = reef.ships.find(
    (s) => s.type === "frigate" && s.health > 0,
  );
  if (!frigate) return null;

  return {
    id: `blackwater_reef_r${state.turnNumber}`,
    gameId: state.gameId,
    player: BLACKWATER_REEF,
    type: "intercept_route",
    data: {
      shipId: frigate.id,
      toCoordinate: blackwaterGuardedRoute(state.scenario.day),
    },
    timestamp: Date.now(),
  };
}

/** Gold standings, Tide first — the scenario's four-round gold objective. */
export function blackwaterScores(state: GameState): {
  tide: number;
  reef: number;
} {
  const gold = (pk: string) =>
    state.players.find((p) => p.publicKey === pk)?.resources.gold ?? 0;
  return { tide: gold(BLACKWATER_TIDE), reef: gold(BLACKWATER_REEF) };
}

// ---------------------------------------------------------------------------
// Route offers — the one shared derivation for the orders console, the chart
// markers and the preview line. One copy of the rules, one call per render.
// ---------------------------------------------------------------------------

export interface BlackwaterRoute {
  coordinate: string;
  name: "Port" | "Wreck";
  /** Normal return if the rival lets it through. */
  gold: number;
  /** Return if the rival's public intercept lands (first payout cut). */
  blocked: number;
}

/**
 * The destinations the human sloop can still sail this round — active
 * Blackwater, human at the helm, a living sloop not yet standing on a
 * route cell, the picket sloop gone, and at least one round left to claim
 * after the sail. Empty otherwise. Never references which route the rival
 * guards: both options always list their own normal/blocked return.
 */
export function blackwaterRoutes(state: GameState): BlackwaterRoute[] {
  if (state.scenario?.id !== "blackwater") return [];
  if (state.gameStatus !== "active") return [];
  const rounds = state.scenario.rounds;
  // Sail this round, claim next — nothing to claim after the final wrap.
  if (state.turnNumber >= rounds) return [];

  const human = state.players[state.currentPlayerIndex];
  if (!human || human.publicKey !== BLACKWATER_TIDE) return [];
  const sloop = human.ships.find((s) => s.type === "sloop" && s.health > 0);
  if (!sloop) return [];
  const onCell = state.gameMap.cells[sloop.position.x]?.[sloop.position.y];
  if (onCell && (onCell.type === "port" || onCell.type === "treasure")) {
    return [];
  }

  // The picket sloop guarding the wreck must be sunk before the sail opens.
  const picketGone = !state.players.some((p) =>
    p.publicKey.startsWith("AI_") &&
    p.ships.some((s) => s.type === "sloop" && s.health > 0),
  );
  if (!picketGone) return [];

  const payouts = Math.max(0, rounds - state.turnNumber);
  const rate = portGold(state.globalWeather);
  const flat = state.gameMap.cells.flat();
  // The two scripted destinations — the scenario asks captains to weigh the
  // safe port against the richer wreck on this exact chart.
  const port = flat.find(
    (c) => c.coordinate === BLACKWATER_PORT && c.type === "port" && !c.owner,
  );
  const wreck = flat.find(
    (c) => c.coordinate === BLACKWATER_WRECK && c.type === "treasure",
  );

  const routes: BlackwaterRoute[] = [];
  if (port) {
    routes.push({
      coordinate: port.coordinate,
      name: "Port",
      gold: rate * payouts,
      // A block cancels at most the first of the remaining payouts.
      blocked: rate * Math.max(0, payouts - 1),
    });
  }
  if (wreck) {
    routes.push({
      coordinate: wreck.coordinate,
      name: "Wreck",
      gold: TERRITORY_RESOURCE_GENERATION.treasure.gold ?? 10,
      blocked: 0,
    });
  }
  return routes;
}
