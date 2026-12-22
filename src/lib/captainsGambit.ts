/**
 * Captain's Gambit — a five-round practice encounter with simultaneous,
 * paired orders.
 *
 * This module is deliberately self-contained and pure: it does not drive the
 * sequential engine, mutate its input, read hidden player orders, or use wall
 * clock/randomness during resolution. The economy itself is not reimplemented
 * here; settlement delegates to the rules-v2 `settleRoutes` engine helper.
 */

import {
  GameEvent,
  GameMap,
  GameState,
  Player,
  Ship,
  TerritoryCell,
  TerritoryCellType,
  TERRITORY_RESOURCE_GENERATION,
  WeatherEffect,
} from "@/types/game";
import { PirateGameManager } from "./pirateGameEngine";
import { GameBalance } from "./gameBalance";
import { portGold, settleRoutes } from "./engine/weather";
import {
  calculateDistance,
  coordinateToString,
  stringToCoordinate,
} from "./engine/utils";

export const GAMBIT_TIDE = "Tide";
export const GAMBIT_REEF = "AI_Reef";
export const GAMBIT_ROUNDS = 5;

export type GambitForecastId = "scripted" | "808343884";
export type GambitOrderKind =
  | "capture"
  | "salvage"
  | "sail"
  | "intercept"
  | "broadside"
  | "hold";

export interface GambitOrder {
  shipId: string;
  kind: GambitOrderKind;
  coordinate?: string;
  targetShipId?: string;
}

export interface GambitOrderOption {
  kind: GambitOrderKind;
  coordinate?: string;
  targetShipId?: string;
  label: string;
  gold?: number;
  blockedGold?: number;
  reason?: string;
  valid: boolean;
}

export interface GambitShipOptions {
  shipId: string;
  type: "sloop" | "frigate";
  position: string;
  orders: GambitOrderOption[];
}

const MAP_SIZE = 10;
const TIDE_HOME = "1,9";
const REEF_HOME = "8,0";
const NEUTRAL_PORT = "4,4";
const WRECK_A = "4,7";
const WRECK_B = "5,2";
const CENTER_WATER = "4,5";
const INTERCEPT_RANGE = 2;
const SALVAGE_GOLD = TERRITORY_RESOURCE_GENERATION.treasure.gold ?? 10;

/** Fixed combat variance: 0.5 makes the variance multiplier exactly 1.0. */
const GAMBIT_RNG = () => 0.5;

const TIDE_SLOOP_START = { x: 1, y: 8 };
const TIDE_FRIGATE_START = { x: 3, y: 6 };
const REEF_SLOOP_START = { x: 8, y: 1 };
const REEF_FRIGATE_START = { x: 6, y: 3 };

const CELLS: Record<string, TerritoryCellType> = {
  // One owned home port per captain, paired by 180-degree rotation.
  [TIDE_HOME]: "port",
  [REEF_HOME]: "port",
  // The central prize port and two rotationally paired wrecks.
  [NEUTRAL_PORT]: "port",
  [WRECK_A]: "treasure",
  [WRECK_B]: "treasure",
  // Rotation-paired terrain. These shape the edges and side channels without
  // closing the three opening routes.
  "0,4": "island",
  "9,5": "island",
  "1,4": "island",
  "8,5": "island",
  "4,0": "island",
  "5,9": "island",
  "2,3": "reef",
  "7,6": "reef",
  "3,2": "reef",
  "6,7": "reef",
};

const CELL_OWNERS: Record<string, string> = {
  [TIDE_HOME]: GAMBIT_TIDE,
  [REEF_HOME]: GAMBIT_REEF,
};

function cellAt(map: GameMap, coordinate: string): TerritoryCell | undefined {
  try {
    const { x, y } = stringToCoordinate(coordinate);
    return map.cells[x]?.[y];
  } catch {
    return undefined;
  }
}

function parseBoardCoordinate(coordinate: string | undefined, size = MAP_SIZE) {
  if (!coordinate || !/^\d+,\d+$/.test(coordinate)) return null;
  const parsed = stringToCoordinate(coordinate);
  if (
    !Number.isInteger(parsed.x) ||
    !Number.isInteger(parsed.y) ||
    parsed.x < 0 ||
    parsed.y < 0 ||
    parsed.x >= size ||
    parsed.y >= size ||
    coordinateToString(parsed) !== coordinate
  ) {
    return null;
  }
  return parsed;
}

function isPassable(cell: TerritoryCell | undefined): boolean {
  return (
    !!cell &&
    (cell.type === "water" || cell.type === "port" || cell.type === "treasure")
  );
}

function gambitMap(): GameMap {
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
        resources: { ...(TERRITORY_RESOURCE_GENERATION[type] ?? {}) },
        isContested: false,
      });
    }
    cells.push(column);
  }
  return { cells, size: MAP_SIZE };
}

function gambitPlayer(
  publicKey: string,
  username: string,
  home: string,
  sloopPosition: { x: number; y: number },
  frigatePosition: { x: number; y: number },
): Player {
  const ships = PirateGameManager.createStartingFleet(publicKey, {
    x: 0,
    y: 0,
  });
  const sloop = ships.find((ship) => ship.type === "sloop");
  const frigate = ships.find((ship) => ship.type === "frigate");
  if (sloop) sloop.position = { ...sloopPosition };
  if (frigate) frigate.position = { ...frigatePosition };

  return {
    publicKey,
    username,
    resources: { gold: 12, crew: 0, cannons: 0, supplies: 0, wood: 0, rum: 0 },
    ships,
    controlledTerritories: [home],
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

/** Strict runtime guard for forecast ids arriving through links or storage. */
export function isValidGambitForecast(v: unknown): v is GambitForecastId {
  return v === "scripted" || v === "808343884";
}

/**
 * Weather active while `round` is planned and settled. Duration is the count
 * of remaining consecutive rounds with that same type, including this one.
 */
export function gambitWeatherForRound(
  forecast: GambitForecastId,
  round: number,
): WeatherEffect | undefined {
  if (!Number.isInteger(round) || round < 1 || round > GAMBIT_ROUNDS) {
    return undefined;
  }

  if (forecast === "scripted") {
    if (round === 1) return { type: "trade_winds", duration: 1, effect: {} };
    if (round === 2) return { type: "storm", duration: 2, effect: {} };
    if (round === 3) return { type: "storm", duration: 1, effect: {} };
    if (round === 4) return { type: "calm", duration: 2, effect: {} };
    return { type: "calm", duration: 1, effect: {} };
  }

  if (round === 1) return undefined;
  return {
    type: "calm",
    duration: GAMBIT_ROUNDS - round + 1,
    effect: {},
  };
}

/**
 * Share link for the practice encounter. The canonical preset is implicit; a
 * seed pins the exact deal — same chart, same rival dice — so a challenge is
 * a true comparison rather than merely the same weather.
 */
export function gambitLink(
  forecast: GambitForecastId = "scripted",
  seed?: number,
): string {
  const params = new URLSearchParams({ voyage: "gambit" });
  if (forecast !== "scripted") params.set("forecast", forecast);
  if (typeof seed === "number" && Number.isFinite(seed)) {
    params.set("seed", String(Math.floor(seed)));
  }
  return `/?${params.toString()}`;
}

/** Gold standings, Tide first — the Gambit match is scored on gold alone. */
export function gambitScores(state: GameState): { tide: number; reef: number } {
  const gold = (key: string) =>
    state.players.find((player) => player.publicKey === key)?.resources.gold ??
    0;
  return { tide: gold(GAMBIT_TIDE), reef: gold(GAMBIT_REEF) };
}

/**
 * Deal the symmetric Gambit opening. Positions are rotation-paired:
 * Tide sloop (1,8) / frigate (3,6), Reef sloop (8,1) / frigate (6,3).
 */
export function startGambit(opts?: {
  forecast?: GambitForecastId;
  seed?: number;
}): GameState {
  const forecast = opts?.forecast ?? "scripted";
  if (!isValidGambitForecast(forecast)) {
    throw new Error(`Invalid Gambit forecast: ${String(forecast)}`);
  }
  const seed = Math.floor(opts?.seed ?? Date.now());

  return {
    gameId: `gambit_${forecast}_${seed}`,
    gameMode: "Casual",
    rulesVersion: 2,
    scenario: { id: "gambit", seed, forecast, rounds: GAMBIT_ROUNDS },
    intercepts: {},
    lastIncome: {},
    incomeHistory: [],
    players: [
      gambitPlayer(
        GAMBIT_TIDE,
        "Tide",
        TIDE_HOME,
        TIDE_SLOOP_START,
        TIDE_FRIGATE_START,
      ),
      gambitPlayer(
        GAMBIT_REEF,
        "Reef",
        REEF_HOME,
        REEF_SLOOP_START,
        REEF_FRIGATE_START,
      ),
    ],
    currentPlayerIndex: 0,
    gameMap: gambitMap(),
    gameStatus: "active",
    currentPhase: "movement",
    turnNumber: 1,
    turnTimeRemaining: 0,
    pendingActions: [],
    eventLog: [],
    globalWeather: gambitWeatherForRound(forecast, 1),
  };
}

// ---------------------------------------------------------------------------
// Seeded rival policy
// ---------------------------------------------------------------------------

function hashParts(...parts: Array<string | number>): number {
  let hash = 2166136261;
  const text = parts.join("|");
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function gambitSeed(state: GameState): number {
  return state.scenario?.id === "gambit" ? state.scenario.seed : 0;
}

/** Pick among exact ties only; the heuristic score remains primary. */
function pickSeeded<T>(
  state: GameState,
  salt: string,
  choices: T[],
  score: (choice: T) => number,
): T | undefined {
  if (choices.length === 0) return undefined;
  let best = Number.POSITIVE_INFINITY;
  for (const choice of choices) best = Math.min(best, score(choice));
  const ties = choices.filter((choice) => score(choice) === best);
  if (ties.length === 1) return ties[0];
  const index = hashParts(gambitSeed(state), state.turnNumber, salt) % ties.length;
  return ties[index];
}

function shipByType(player: Player, type: "sloop" | "frigate"): Ship | undefined {
  return player.ships.find((ship) => ship.type === type && ship.health > 0);
}

function broadsideReach(attacker: Ship): number {
  return GameBalance.SHIP_BALANCE[attacker.type].range * 1.5;
}

function inBroadsideRange(attacker: Ship, target: Ship): boolean {
  return calculateDistance(attacker.position, target.position) <= broadsideReach(attacker);
}

function routeCells(state: GameState): TerritoryCell[] {
  return state.gameMap.cells
    .flat()
    .filter((cell) => cell.type === "port" || cell.type === "treasure");
}

/**
 * Reef's sealed policy. It reads only the public frozen state; the resolver
 * invokes it before pairing plans and never passes player orders into it.
 */
export function reefPlan(state: GameState): GambitOrder[] {
  if (state.scenario?.id !== "gambit" || state.gameStatus !== "active") return [];
  const reef = state.players.find((player) => player.publicKey === GAMBIT_REEF);
  const tide = state.players.find((player) => player.publicKey === GAMBIT_TIDE);
  if (!reef || !tide) return [];

  const orders: GambitOrder[] = [];
  const sloop = shipByType(reef, "sloop");
  const frigate = shipByType(reef, "frigate");

  if (sloop) {
    const sloopCoord = coordinateToString(sloop.position);
    const here = cellAt(state.gameMap, sloopCoord);
    const openWrecks = routeCells(state).filter(
      (cell) => cell.type === "treasure" && cell.owner !== GAMBIT_REEF,
    );
    const openPorts = routeCells(state).filter(
      (cell) => cell.type === "port" && cell.owner !== GAMBIT_REEF,
    );
    const nearestWreck = pickSeeded(
      state,
      `reef-sloop-wreck-${sloopCoord}`,
      openWrecks,
      (cell) => calculateDistance(sloop.position, stringToCoordinate(cell.coordinate)),
    );
    const nearestPort = pickSeeded(
      state,
      `reef-sloop-port-${sloopCoord}`,
      openPorts,
      (cell) =>
        (cell.owner ? 100 : 0) +
        calculateDistance(sloop.position, stringToCoordinate(cell.coordinate)),
    );

    let order: GambitOrder = { shipId: sloop.id, kind: "hold" };
    if (state.globalWeather?.type === "storm" && nearestWreck) {
      // In a storm a 10-gold wreck beats the two-gold port rate.
      order = {
        shipId: sloop.id,
        kind: "salvage",
        coordinate: nearestWreck.coordinate,
      };
    } else if (here?.type === "port" && here.owner === GAMBIT_REEF) {
      order = { shipId: sloop.id, kind: "hold" };
    } else if (here?.type === "port" && here.owner !== GAMBIT_REEF) {
      order = {
        shipId: sloop.id,
        kind: "capture",
        coordinate: here.coordinate,
      };
    } else if (nearestPort) {
      order = {
        shipId: sloop.id,
        kind: "capture",
        coordinate: nearestPort.coordinate,
      };
    } else if (nearestWreck) {
      order = {
        shipId: sloop.id,
        kind: "salvage",
        coordinate: nearestWreck.coordinate,
      };
    } else {
      const ownedPort = routeCells(state).find(
        (cell) => cell.type === "port" && cell.owner === GAMBIT_REEF,
      );
      if (ownedPort && ownedPort.coordinate !== sloopCoord) {
        order = {
          shipId: sloop.id,
          kind: "sail",
          coordinate: ownedPort.coordinate,
        };
      }
    }
    orders.push(order);
  }

  if (frigate) {
    const tideSloop = shipByType(tide, "sloop");
    let order: GambitOrder | null = null;

    if (tideSloop && inBroadsideRange(frigate, tideSloop)) {
      order = {
        shipId: frigate.id,
        kind: "broadside",
        targetShipId: tideSloop.id,
      };
    } else if (tideSloop) {
      const inReachRoutes = routeCells(state).filter((cell) => {
        if (cell.owner === GAMBIT_REEF) return false;
        return (
          calculateDistance(frigate.position, stringToCoordinate(cell.coordinate)) <=
          INTERCEPT_RANGE
        );
      });
      const denialTarget = pickSeeded(
        state,
        `reef-frigate-intercept-${coordinateToString(frigate.position)}`,
        inReachRoutes,
        (cell) =>
          calculateDistance(tideSloop.position, stringToCoordinate(cell.coordinate)) -
          // Value breaks otherwise equal route choices without dominating the
          // "nearest to Tide's sloop" denial heuristic.
          (cell.type === "treasure" ? SALVAGE_GOLD : portGold(state.globalWeather)) /
            100,
      );
      if (denialTarget) {
        order = {
          shipId: frigate.id,
          kind: "intercept",
          coordinate: denialTarget.coordinate,
        };
      }
    }

    if (!order) {
      const center = cellAt(state.gameMap, NEUTRAL_PORT);
      const centerCoordinate = isPassable(center) ? NEUTRAL_PORT : CENTER_WATER;
      order =
        coordinateToString(frigate.position) === centerCoordinate
          ? { shipId: frigate.id, kind: "hold" }
          : {
              shipId: frigate.id,
              kind: "sail",
              coordinate: centerCoordinate,
            };
    }
    orders.push(order);
  }

  return orders;
}

// ---------------------------------------------------------------------------
// Order validation and simultaneous resolution
// ---------------------------------------------------------------------------

interface InvalidOrderNote {
  captain: string;
  shipId?: string;
  order?: GambitOrder;
  reason: string;
}

interface CaptainOrders {
  orders: Map<string, GambitOrder>;
  invalid: InvalidOrderNote[];
}

function validateSingleOrder(
  state: GameState,
  captain: Player,
  ship: Ship,
  order: GambitOrder,
): string | null {
  const kind = order.kind;
  const isSloop = ship.type === "sloop";
  const isFrigate = ship.type === "frigate";

  if (kind === "hold") return null;
  if (isSloop && !["capture", "salvage", "sail"].includes(kind)) {
    return `A sloop cannot use ${kind}`;
  }
  if (isFrigate && !["intercept", "broadside", "sail"].includes(kind)) {
    return `A frigate cannot use ${kind}`;
  }
  if (!isSloop && !isFrigate) return "Only sloops and frigates sail in Gambit";

  if (kind === "broadside") {
    if (!order.targetShipId) return "Broadside is missing a target ship";
    const owner = state.players.find((player) =>
      player.ships.some((candidate) => candidate.id === order.targetShipId),
    );
    const target = owner?.ships.find(
      (candidate) => candidate.id === order.targetShipId,
    );
    if (!owner || !target) return "Broadside target does not exist";
    if (owner.publicKey === captain.publicKey) {
      return "Cannot broadside a friendly ship";
    }
    if (target.health <= 0) return "Broadside target is already sunk";
    if (!inBroadsideRange(ship, target)) {
      return "Broadside target is outside firing range";
    }
    return null;
  }

  if (!order.coordinate) return `${kind} is missing a coordinate`;
  const parsed = parseBoardCoordinate(order.coordinate, state.gameMap.size);
  if (!parsed) return `${order.coordinate} is not a valid chart coordinate`;
  const cell = state.gameMap.cells[parsed.x]?.[parsed.y];
  if (!cell) return `${order.coordinate} is not on the chart`;

  if (kind === "capture") {
    if (cell.type !== "port") return "Capture must target a port";
    if (cell.owner === captain.publicKey) return "Port is already controlled";
    return null;
  }
  if (kind === "salvage") {
    if (cell.type !== "treasure") return "Salvage must target a wreck";
    if (cell.owner === captain.publicKey) return "Wreck is already controlled";
    return null;
  }
  if (kind === "sail") {
    if (!isPassable(cell)) return "Cannot sail into impassable terrain";
    return null;
  }

  // Intercept is the remaining frigate order. The scenario follows the same
  // target type and two-cell reach rules as the rules-v2 economy. Ownership
  // is not excluded here; settlement itself ensures only opposing orders deny.
  if (cell.type !== "port" && cell.type !== "treasure") {
    return "Intercept must target a port or wreck";
  }
  if (calculateDistance(ship.position, parsed) > INTERCEPT_RANGE) {
    return "Intercept target is outside the frigate's two-cell reach";
  }
  return null;
}

function validateCaptainOrders(
  state: GameState,
  captainKey: string,
  rawOrders: GambitOrder[],
): CaptainOrders {
  const captain = state.players.find((player) => player.publicKey === captainKey);
  const result: CaptainOrders = { orders: new Map(), invalid: [] };
  if (!captain) return result;

  const grouped = new Map<string, GambitOrder[]>();
  const inputOrders = Array.isArray(rawOrders) ? rawOrders : [];
  for (const order of inputOrders) {
    if (!order || typeof order.shipId !== "string") {
      result.invalid.push({
        captain: captainKey,
        reason: "Malformed order",
      });
      continue;
    }
    const owner = state.players.find((player) =>
      player.ships.some((ship) => ship.id === order.shipId),
    );
    if (owner?.publicKey !== captainKey) {
      result.invalid.push({
        captain: captainKey,
        shipId: order.shipId,
        order,
        reason: "Order does not belong to this captain",
      });
      continue;
    }
    const list = grouped.get(order.shipId) ?? [];
    list.push(order);
    grouped.set(order.shipId, list);
  }

  for (const ship of captain.ships.filter((candidate) => candidate.health > 0)) {
    const list = grouped.get(ship.id) ?? [];
    if (list.length === 0) {
      result.invalid.push({
        captain: captainKey,
        shipId: ship.id,
        reason: "No order given; holding position",
      });
      result.orders.set(ship.id, { shipId: ship.id, kind: "hold" });
      continue;
    }
    if (list.length > 1) {
      result.invalid.push({
        captain: captainKey,
        shipId: ship.id,
        order: list[0],
        reason: "Duplicate orders for one ship; holding position",
      });
      result.orders.set(ship.id, { shipId: ship.id, kind: "hold" });
      continue;
    }

    const order = list[0]!;
    const reason = validateSingleOrder(state, captain, ship, order);
    if (reason) {
      result.invalid.push({ captain: captainKey, shipId: ship.id, order, reason });
      result.orders.set(ship.id, { shipId: ship.id, kind: "hold" });
    } else {
      result.orders.set(ship.id, order);
    }
  }

  return result;
}

function isMoveOrder(kind: GambitOrderKind): boolean {
  return kind === "capture" || kind === "salvage" || kind === "sail";
}

interface MovementPlan {
  ship: Ship;
  captain: string;
  order: GambitOrder;
  path: Array<{ x: number; y: number }>;
}

function pathKey(position: { x: number; y: number }): string {
  return coordinateToString(position);
}

function greedyPath(
  state: GameState,
  ship: Ship,
  target: { x: number; y: number },
  stationaryCells: Set<string>,
): Array<{ x: number; y: number }> {
  const path = [{ ...ship.position }];
  let current = { ...ship.position };

  for (let step = 0; step < ship.speed; step++) {
    if (current.x === target.x && current.y === target.y) break;
    const currentDistance = calculateDistance(current, target);
    const candidates: Array<{
      x: number;
      y: number;
      distance: number;
      manhattan: number;
    }> = [];

    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        if (dx === 0 && dy === 0) continue;
        const next = { x: current.x + dx, y: current.y + dy };
        if (
          next.x < 0 ||
          next.y < 0 ||
          next.x >= state.gameMap.size ||
          next.y >= state.gameMap.size
        ) {
          continue;
        }
        const key = pathKey(next);
        const cell = state.gameMap.cells[next.x]?.[next.y];
        if (!isPassable(cell) || stationaryCells.has(key)) continue;
        const distance = calculateDistance(next, target);
        if (distance < currentDistance) {
          candidates.push({
            ...next,
            distance,
            manhattan:
              Math.abs(target.x - next.x) + Math.abs(target.y - next.y),
          });
        }
      }
    }

    candidates.sort(
      (a, b) =>
        a.distance - b.distance ||
        a.manhattan - b.manhattan ||
        a.x - b.x ||
        a.y - b.y,
    );
    const next = candidates[0];
    if (!next) break;
    current = { x: next.x, y: next.y };
    path.push({ ...current });
  }

  return path;
}

function resolveMovement(
  state: GameState,
  allOrders: Map<string, { order: GambitOrder; captain: string }>,
): {
  players: Player[];
  events: Array<{
    shipId: string;
    captain: string;
    type: Ship["type"];
    from: string;
    to: string;
    target?: string;
    kind: GambitOrderKind;
    bounced: boolean;
  }>;
  collisions: string[];
  /** Route cells where opposing movers' simultaneous claim endpoints collided. */
  claimContests: string[];
} {
  const livingShips = state.players.flatMap((player) =>
    player.ships
      .filter((ship) => ship.health > 0)
      .map((ship) => ({ ship, captain: player.publicKey })),
  );

  const movingIds = new Set(
    livingShips
      .filter(({ ship }) => {
        const order = allOrders.get(ship.id)?.order;
        if (!order || !isMoveOrder(order.kind) || !order.coordinate) return false;
        // A move-and-claim order for the cell already occupied has no movement
        // component: the ship is stationary cover for every other mover.
        return order.coordinate !== pathKey(ship.position);
      })
      .map(({ ship }) => ship.id),
  );
  const stationaryCells = new Set(
    livingShips
      .filter(({ ship }) => !movingIds.has(ship.id))
      .map(({ ship }) => pathKey(ship.position)),
  );

  const plans: MovementPlan[] = [];
  for (const { ship, captain } of livingShips) {
    if (!movingIds.has(ship.id)) continue;
    const order = allOrders.get(ship.id)?.order;
    if (!order || !isMoveOrder(order.kind) || !order.coordinate) continue;
    const target = parseBoardCoordinate(order.coordinate, state.gameMap.size);
    if (!target) continue;
    plans.push({
      ship,
      captain,
      order,
      path: greedyPath(state, ship, target, stationaryCells),
    });
  }

  // Simultaneous endpoint conflict resolution. Every conflicted mover backs
  // up one step at a time, with no seat or player ordering priority. Starting
  // cells are distinct in a legal Gambit position, so this terminates.
  const cuts = new Map<string, number>(
    plans.map((plan) => [plan.ship.id, plan.path.length - 1]),
  );
  const collidedShipIds = new Set<string>();
  const claimContests = new Set<string>();
  const planById = new Map(plans.map((plan) => [plan.ship.id, plan]));
  for (let iteration = 0; iteration < 32; iteration++) {
    const endpoints = new Map<string, string[]>();
    const stationaryNow = new Set(
      livingShips
        .filter(({ ship }) => !movingIds.has(ship.id))
        .map(({ ship }) => pathKey(ship.position)),
    );

    for (const plan of plans) {
      const cut = cuts.get(plan.ship.id) ?? 0;
      const endpoint = pathKey(plan.path[cut] ?? plan.path[0]!);
      const list = endpoints.get(endpoint) ?? [];
      list.push(plan.ship.id);
      endpoints.set(endpoint, list);
    }

    const conflicted = new Set<string>();
    for (const [endpoint, ids] of endpoints) {
      if (ids.length <= 1) continue;
      ids.forEach((id) => conflicted.add(id));

      // If the collision itself is the simultaneous race for a route, both
      // captains have made a paired claim attempt even though the symmetric
      // bounce means neither ends the movement phase in the berth.
      const claimingCaptains = new Set<string>();
      for (const id of ids) {
        const plan = planById.get(id);
        if (
          plan &&
          (plan.order.kind === "capture" || plan.order.kind === "salvage") &&
          plan.order.coordinate === endpoint
        ) {
          claimingCaptains.add(plan.captain);
        }
      }
      if (claimingCaptains.size > 1) claimContests.add(endpoint);
    }
    for (const plan of plans) {
      const cut = cuts.get(plan.ship.id) ?? 0;
      const endpoint = pathKey(plan.path[cut] ?? plan.path[0]!);
      if (stationaryNow.has(endpoint)) conflicted.add(plan.ship.id);
    }
    if (conflicted.size === 0) break;

    for (const id of conflicted) {
      collidedShipIds.add(id);
      cuts.set(id, Math.max(0, (cuts.get(id) ?? 0) - 1));
    }
  }

  const finalPositions = new Map<string, { x: number; y: number }>();
  const events: Array<{
    shipId: string;
    captain: string;
    type: Ship["type"];
    from: string;
    to: string;
    target?: string;
    kind: GambitOrderKind;
    bounced: boolean;
  }> = [];

  for (const plan of plans) {
    const cut = cuts.get(plan.ship.id) ?? 0;
    const final = plan.path[cut] ?? plan.path[0]!;
    finalPositions.set(plan.ship.id, { ...final });
    const from = pathKey(plan.ship.position);
    const to = pathKey(final);
    if (from !== to) {
      events.push({
        shipId: plan.ship.id,
        captain: plan.captain,
        type: plan.ship.type,
        from,
        to,
        target: plan.order.coordinate,
        kind: plan.order.kind,
        bounced: collidedShipIds.has(plan.ship.id),
      });
    }
  }

  const players = state.players.map((player) => ({
    ...player,
    ships: player.ships.map((ship) => {
      const final = finalPositions.get(ship.id);
      if (!final) return ship;
      if (final.x === ship.position.x && final.y === ship.position.y) return ship;
      return {
        ...ship,
        previousPosition: { ...ship.position },
        position: { ...final },
      };
    }),
  }));

  return {
    players,
    events,
    collisions: Array.from(collidedShipIds).sort(),
    claimContests: Array.from(claimContests).sort(),
  };
}

function findOwnerAndShip(
  players: Player[],
  shipId: string,
): { owner: Player; ship: Ship } | undefined {
  for (const owner of players) {
    const ship = owner.ships.find((candidate) => candidate.id === shipId);
    if (ship) return { owner, ship };
  }
  return undefined;
}

function controlledTerritoriesFromMap(map: GameMap, captain: string): string[] {
  return map.cells
    .flat()
    .filter((cell) => cell.owner === captain)
    .map((cell) => cell.coordinate);
}

function receiptGold(receipt: { gold: number; salvage: number } | undefined): number {
  return (receipt?.gold ?? 0) + (receipt?.salvage ?? 0);
}

/**
 * Resolve one paired round. The input state is never mutated; Reef's plan is
 * derived from the frozen public snapshot before order validation begins.
 */
export function resolveGambitRound(
  state: GameState,
  playerOrders: GambitOrder[],
  reefOrdersOverride?: GambitOrder[],
): GameState {
  if (state.scenario?.id !== "gambit" || state.gameStatus !== "active") {
    return state;
  }

  const round = state.turnNumber;
  // ER-integrated matches pass reef's orders exactly as sealed onchain;
  // otherwise the deterministic policy computes them here as always.
  const reefOrders = reefOrdersOverride ?? reefPlan(state);
  const tideValidated = validateCaptainOrders(state, GAMBIT_TIDE, playerOrders);
  const reefValidated = validateCaptainOrders(state, GAMBIT_REEF, reefOrders);

  const allOrders = new Map<string, { order: GambitOrder; captain: string }>();
  for (const [shipId, order] of tideValidated.orders) {
    allOrders.set(shipId, { order, captain: GAMBIT_TIDE });
  }
  for (const [shipId, order] of reefValidated.orders) {
    allOrders.set(shipId, { order, captain: GAMBIT_REEF });
  }

  let eventSequence = 0;
  const events: GameEvent[] = [];
  const addEvent = (
    type: GameEvent["type"],
    playerId: string,
    description: string,
    data: any,
  ) => {
    eventSequence += 1;
    events.push({
      id: `${state.gameId}_r${round}_e${eventSequence}`,
      type,
      playerId,
      turnNumber: round,
      timestamp: round * 1000 + eventSequence,
      description,
      data,
    });
  };

  for (const note of [...tideValidated.invalid, ...reefValidated.invalid]) {
    addEvent(
      "move_executed",
      note.captain,
      `${note.shipId ?? "Order"} held: ${note.reason}.`,
      {
        shipId: note.shipId,
        kind: "hold",
        originalKind: note.order?.kind,
        reason: note.reason,
        orderRejected: true,
      },
    );
  }

  // 1. Movement, simultaneous and conflict-symmetric.
  const movement = resolveMovement(state, allOrders);
  for (const moved of movement.events) {
    addEvent(
      "ship_moved",
      moved.captain,
      `${moved.type} moved to ${moved.to}.`,
      {
        shipId: moved.shipId,
        from: moved.from,
        to: moved.to,
        target: moved.target,
        kind: moved.kind,
        bounced: moved.bounced,
      },
    );
  }

  // 2. Broadsides are all computed from one post-movement snapshot, then
  // applied together. A firing ship therefore never gains a sequencing edge.
  const postMovementPlayers = movement.players;
  const damageByTarget = new Map<string, number>();
  const shots: Array<{
    attackerOwner: Player;
    attacker: Ship;
    targetOwner: Player;
    target: Ship;
    damage: number;
    isCritical: boolean;
    distance: number;
  }> = [];

  const firingOrders = Array.from(allOrders.values()).filter(
    ({ order }) => order.kind === "broadside",
  );
  for (const { order } of firingOrders) {
    const attackerInfo = findOwnerAndShip(postMovementPlayers, order.shipId);
    const targetInfo = order.targetShipId
      ? findOwnerAndShip(postMovementPlayers, order.targetShipId)
      : undefined;
    if (!attackerInfo || !targetInfo) continue;
    const { owner: attackerOwner, ship: attacker } = attackerInfo;
    const { owner: targetOwner, ship: target } = targetInfo;
    if (attacker.health <= 0 || target.health <= 0) continue;
    if (attackerOwner.publicKey === targetOwner.publicKey) continue;
    const distance = calculateDistance(attacker.position, target.position);
    if (distance > broadsideReach(attacker)) continue;

    const { damage, isCritical } = GameBalance.calculateCombatDamage(
      attacker.type,
      target.type,
      attacker.health,
      target.defense,
      round,
      false,
      distance,
      GAMBIT_RNG,
    );
    if (damage <= 0) continue;
    damageByTarget.set(target.id, (damageByTarget.get(target.id) ?? 0) + damage);
    shots.push({
      attackerOwner,
      attacker,
      targetOwner,
      target,
      damage,
      isCritical,
      distance,
    });
  }

  const combatPlayers = postMovementPlayers.map((player) => ({
    ...player,
    ships: player.ships.map((ship) => {
      const damage = damageByTarget.get(ship.id) ?? 0;
      if (damage === 0) return ship;
      return { ...ship, health: Math.max(0, ship.health - damage) };
    }),
  }));

  const finalShipHealth = new Map<string, number>();
  for (const player of combatPlayers) {
    for (const ship of player.ships) finalShipHealth.set(ship.id, ship.health);
  }

  for (const shot of shots) {
    const targetDestroyed = (finalShipHealth.get(shot.target.id) ?? 0) === 0;
    const attackerName = shot.attackerOwner.username ?? shot.attackerOwner.publicKey;
    const targetName = shot.targetOwner.username ?? shot.targetOwner.publicKey;
    addEvent(
      "ship_attacked",
      shot.attackerOwner.publicKey,
      `${attackerName}'s ${shot.attacker.type} hit ${targetName}'s ${shot.target.type} for ${shot.damage} damage${targetDestroyed ? ", destroying it" : ""}.`,
      {
        shipId: shot.attacker.id,
        targetShipId: shot.target.id,
        damage: shot.damage,
        isCritical: shot.isCritical,
        targetDestroyed,
        distance: shot.distance,
        attackerType: shot.attacker.type,
        targetType: shot.target.type,
        attackerOwner: shot.attackerOwner.publicKey,
        targetOwner: shot.targetOwner.publicKey,
      },
    );
  }

  const interruptedShips = new Set(
    Array.from(damageByTarget.entries())
      .filter(([, damage]) => damage > 0)
      .map(([shipId]) => shipId),
  );

  // 3. Successful surviving sloops claim their targets. Simultaneous rival
  // claims contest the cell and ownership does not change. A race whose
  // endpoint collision repelled both movers is also a contest, but distant
  // ships merely sailing toward the same prize do not contest it early.
  const movementClaimContests = new Set(movement.claimContests);
  const claimAttempts = new Map<
    string,
    Array<{ captain: string; ship: Ship; order: GambitOrder }>
  >();
  for (const { order, captain } of allOrders.values()) {
    if (order.kind !== "capture" && order.kind !== "salvage") continue;
    if (!order.coordinate) continue;
    const info = findOwnerAndShip(combatPlayers, order.shipId);
    if (!info || info.ship.health <= 0) continue;
    if (interruptedShips.has(info.ship.id)) continue;
    const cell = cellAt(state.gameMap, order.coordinate);
    if (!cell) continue;
    if (order.kind === "capture" && cell.type !== "port") continue;
    if (order.kind === "salvage" && cell.type !== "treasure") continue;
    if (coordinateToString(info.ship.position) !== order.coordinate) continue;
    const attempts = claimAttempts.get(order.coordinate) ?? [];
    attempts.push({ captain, ship: info.ship, order });
    claimAttempts.set(order.coordinate, attempts);
  }

  const successfulClaims: Array<{
    captain: string;
    ship: Ship;
    order: GambitOrder;
    coordinate: string;
    previousOwner: string | null;
    cellType: TerritoryCellType;
  }> = [];
  const contestedCoordinates: string[] = [];
  const ownershipChanges = new Map<string, string>();
  const contestedSet = new Set<string>();

  for (const [coordinate, attempts] of claimAttempts) {
    const distinctCaptains = new Set(attempts.map((attempt) => attempt.captain));
    if (distinctCaptains.size > 1 || movementClaimContests.has(coordinate)) {
      contestedCoordinates.push(coordinate);
      contestedSet.add(coordinate);
      continue;
    }
    const attempt = attempts[0];
    if (!attempt) continue;
    const cell = cellAt(state.gameMap, coordinate);
    if (!cell) continue;
    ownershipChanges.set(coordinate, attempt.captain);
    successfulClaims.push({
      ...attempt,
      coordinate,
      previousOwner: cell.owner,
      cellType: cell.type,
    });
  }

  for (const coordinate of movementClaimContests) {
    if (contestedSet.has(coordinate)) continue;
    contestedCoordinates.push(coordinate);
    contestedSet.add(coordinate);
  }

  const claimedMap: GameMap = {
    ...state.gameMap,
    cells: state.gameMap.cells.map((row) =>
      row.map((cell) => {
        if (ownershipChanges.has(cell.coordinate)) {
          return {
            ...cell,
            owner: ownershipChanges.get(cell.coordinate) ?? null,
            isContested: false,
          };
        }
        if (contestedSet.has(cell.coordinate)) {
          return { ...cell, isContested: true };
        }
        return cell;
      }),
    ),
  };

  const claimedPlayers = combatPlayers.map((player) => ({
    ...player,
    controlledTerritories: controlledTerritoriesFromMap(
      claimedMap,
      player.publicKey,
    ),
  }));

  for (const claim of successfulClaims) {
    const captain = claimedPlayers.find((player) => player.publicKey === claim.captain);
    const captainName = captain?.username ?? claim.captain;
    addEvent(
      "territory_claimed",
      claim.captain,
      `${captainName}'s sloop claimed ${claim.coordinate}.`,
      {
        shipId: claim.ship.id,
        coordinate: claim.coordinate,
        owner: claim.captain,
        previousOwner: claim.previousOwner,
        cellType: claim.cellType,
        kind: claim.order.kind,
      },
    );
  }

  // 4. Intercepts are public orders for this settlement only. Any hit on the
  // frigate interrupted the order, even though movement had already resolved.
  const roundIntercepts: Record<string, string> = {};
  const activeIntercepts: Array<{ captain: string; shipId: string; coordinate: string }> = [];
  for (const { order, captain } of allOrders.values()) {
    if (order.kind !== "intercept" || !order.coordinate) continue;
    const info = findOwnerAndShip(claimedPlayers, order.shipId);
    if (!info || info.ship.health <= 0 || interruptedShips.has(info.ship.id)) {
      continue;
    }
    roundIntercepts[captain] = order.coordinate;
    activeIntercepts.push({
      captain,
      shipId: info.ship.id,
      coordinate: order.coordinate,
    });
  }

  // 5. The shared rules-v2 settlement prices the outgoing weather, consumes
  // wrecks even when denied, applies opposing interception, and clears orders.
  const preSettlement: GameState = {
    ...state,
    players: claimedPlayers,
    gameMap: claimedMap,
    intercepts: roundIntercepts,
    eventLog: [...state.eventLog, ...events],
  };
  const settled = settleRoutes(preSettlement);
  const incomeHistory = [
    ...(state.incomeHistory ?? []),
    settled.lastIncome ?? {},
  ];

  const newTurn = round + 1;
  const forecast = state.scenario.forecast;
  const nextWeather = gambitWeatherForRound(forecast, newTurn);
  const completed = round >= (state.scenario.rounds ?? GAMBIT_ROUNDS);
  // A level finish has no winner key at all; a decisive one is attached only
  // after the strict gold comparison below.
  const { winner: _staleWinner, ...stateWithoutWinner } = state;
  const settledState: GameState = {
    ...stateWithoutWinner,
    players: settled.players,
    gameMap: settled.gameMap,
    lastIncome: settled.lastIncome,
    incomeHistory,
    intercepts: settled.intercepts,
    turnNumber: newTurn,
    globalWeather: nextWeather,
    gameStatus: completed ? "completed" : "active",
    pendingActions: [],
    eventLog: [...state.eventLog, ...events],
  };

  if (completed) {
    const scores = gambitScores({ ...settledState, players: settled.players });
    if (scores.tide > scores.reef) settledState.winner = GAMBIT_TIDE;
    else if (scores.reef > scores.tide) settledState.winner = GAMBIT_REEF;
  }

  if ((state.globalWeather?.type ?? null) !== (nextWeather?.type ?? null)) {
    const from = state.globalWeather?.type ?? "no weather";
    const to = nextWeather?.type ?? "no weather";
    addEvent(
      "weather_change",
      "system",
      `Weather changes from ${from} to ${to}.`,
      {
        round: newTurn,
        from: state.globalWeather?.type ?? null,
        to: nextWeather?.type ?? null,
        forecast,
      },
    );
  }

  const tideIncome = settled.lastIncome?.[GAMBIT_TIDE];
  const reefIncome = settled.lastIncome?.[GAMBIT_REEF];
  addEvent(
    "move_executed",
    "system",
    `Round ${round} resolved: Tide gained ${receiptGold(tideIncome)} gold, Reef gained ${receiptGold(reefIncome)} gold.`,
    {
      round,
      summary: true,
      collisions: movement.collisions,
      claims: successfulClaims.map((claim) => ({
        captain: claim.captain,
        coordinate: claim.coordinate,
        kind: claim.order.kind,
      })),
      contested: contestedCoordinates,
      intercepts: activeIntercepts,
      interrupted: Array.from(interruptedShips).sort(),
      income: settled.lastIncome,
      completed,
      winner: settledState.winner ?? null,
    },
  );

  return {
    ...settledState,
    eventLog: [...state.eventLog, ...events],
  };
}

// ---------------------------------------------------------------------------
// UI-support analysis helpers
// ---------------------------------------------------------------------------

/**
 * Forecast-aware port projection. The encounter's weather schedule is known
 * before the first order — the console even names next round's sky — so a
 * projection priced at the current rate would teach the wrong lesson: a
 * port capturing into the scripted storm is worth barely half its trade-wind
 * face value. Sum the rate each remaining settlement will actually pay.
 * `blocked` drops the first settlement — one interception, one payout.
 */
function projectedPortGold(
  state: GameState,
  ship: Ship,
  coordinate: string,
): { gold: number; blocked: number } {
  const target = parseBoardCoordinate(coordinate, state.gameMap.size);
  if (!target) return { gold: 0, blocked: 0 };
  const distance = calculateDistance(ship.position, target);
  const legs = distance === 0 ? 0 : Math.ceil(distance / ship.speed);
  const arrivalRound = state.turnNumber + Math.max(0, legs - 1);
  const conservativeArrival = Math.max(arrivalRound, state.turnNumber + 1);
  const rounds = state.scenario?.id === "gambit" ? state.scenario.rounds : GAMBIT_ROUNDS;
  const forecast =
    state.scenario?.id === "gambit" ? state.scenario.forecast : "scripted";

  let gold = 0;
  let firstRate: number | null = null;
  for (let round = conservativeArrival; round <= rounds; round++) {
    const rate = portGold(gambitWeatherForRound(forecast, round) ?? null);
    if (firstRate === null) firstRate = rate;
    gold += rate;
  }
  return {
    gold,
    blocked: firstRate === null ? 0 : gold - firstRate,
  };
}

function sailPreviewOptions(
  state: GameState,
  ship: Ship,
): GambitOrderOption[] {
  const options: GambitOrderOption[] = [];
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      if (dx === 0 && dy === 0) continue;
      const target = {
        x: ship.position.x + dx * ship.speed,
        y: ship.position.y + dy * ship.speed,
      };
      if (
        target.x < 0 ||
        target.y < 0 ||
        target.x >= state.gameMap.size ||
        target.y >= state.gameMap.size
      ) {
        continue;
      }
      const coordinate = coordinateToString(target);
      const cell = cellAt(state.gameMap, coordinate);
      if (!isPassable(cell)) continue;
      options.push({
        kind: "sail",
        coordinate,
        label: `Sail toward ${coordinate}`,
        valid: ship.health > 0,
        reason: ship.health > 0 ? undefined : "Ship is sunk",
      });
    }
  }
  return options;
}

/**
 * Contextual order cards for the frozen round. Invalid cards remain present
 * when the reason explains a nearby/important but unavailable choice.
 */
export function gambitOrderOptions(
  state: GameState,
  playerKey: string,
): GambitShipOptions[] {
  const player = state.players.find((candidate) => candidate.publicKey === playerKey);
  if (!player || state.scenario?.id !== "gambit") return [];
  const opponents = state.players.filter(
    (candidate) => candidate.publicKey !== playerKey,
  );
  const routes = routeCells(state);

  return player.ships
    .filter((ship) => ship.type === "sloop" || ship.type === "frigate")
    .map((ship): GambitShipOptions => {
      const position = coordinateToString(ship.position);
      const orders: GambitOrderOption[] = [];
      const alive = ship.health > 0;

      if (ship.type === "sloop") {
        for (const cell of routes.filter((route) => route.type === "port")) {
          const own = cell.owner === playerKey;
          const projection = projectedPortGold(state, ship, cell.coordinate);
          orders.push({
            kind: "capture",
            coordinate: cell.coordinate,
            label: cell.owner
              ? own
                ? `Capture your own port at ${cell.coordinate}`
                : `Capture the enemy port at ${cell.coordinate}`
              : `Capture the neutral port at ${cell.coordinate}`,
            gold: own ? undefined : projection.gold,
            blockedGold: own ? undefined : projection.blocked,
            valid: alive && !own,
            reason: !alive
              ? "Ship is sunk"
              : own
                ? "Port is already controlled"
                : undefined,
          });
        }
        for (const cell of routes.filter((route) => route.type === "treasure")) {
          orders.push({
            kind: "salvage",
            coordinate: cell.coordinate,
            label: `Salvage the wreck at ${cell.coordinate}`,
            gold: SALVAGE_GOLD,
            blockedGold: 0,
            valid: alive,
            reason: alive ? undefined : "Ship is sunk",
          });
        }
      }

      if (ship.type === "frigate") {
        for (const cell of routes) {
          const distance = calculateDistance(
            ship.position,
            stringToCoordinate(cell.coordinate),
          );
          const inRange = distance <= INTERCEPT_RANGE;
          orders.push({
            kind: "intercept",
            coordinate: cell.coordinate,
            label: `Intercept ${cell.coordinate}`,
            valid: alive && inRange,
            reason: !alive
              ? "Ship is sunk"
              : inRange
                ? undefined
                : "Outside the frigate's two-cell intercept reach",
          });
        }
        for (const opponent of opponents) {
          for (const target of opponent.ships) {
            const inRange = alive && target.health > 0 && inBroadsideRange(ship, target);
            orders.push({
              kind: "broadside",
              targetShipId: target.id,
              label: `Broadside the enemy ${target.type}`,
              valid: inRange,
              reason: !alive
                ? "Ship is sunk"
                : target.health <= 0
                  ? "Target is already sunk"
                  : !inRange
                    ? "Target is outside firing range"
                    : undefined,
            });
          }
        }
      }

      orders.push(...sailPreviewOptions(state, ship));
      orders.push({
        kind: "hold",
        label: "Hold position",
        valid: alive,
        reason: alive ? undefined : "Ship is sunk",
      });

      return {
        shipId: ship.id,
        type: ship.type as "sloop" | "frigate",
        position,
        orders,
      };
    });
}

/**
 * Identify the largest round-by-round score swing and ground the explanation
 * in receipts/events that actually happened. No counterfactual causes.
 */
export function gambitTurningPoint(
  state: GameState,
): { round: number; text: string } | null {
  const history = state.incomeHistory ?? [];
  if (history.length === 0) return null;

  interface SwingRound {
    round: number;
    swing: number;
    tideGain: number;
    reefGain: number;
    tideDenied: number;
    reefDenied: number;
  }
  let best: SwingRound | null = null;

  for (let index = 0; index < history.length; index++) {
    const row = history[index];
    if (!row) continue;
    const tide = row[GAMBIT_TIDE];
    const reef = row[GAMBIT_REEF];
    const round = tide?.round ?? reef?.round ?? index + 1;
    const tideGain = receiptGold(tide);
    const reefGain = receiptGold(reef);
    const tideDenied = tide?.denied ?? 0;
    const reefDenied = reef?.denied ?? 0;
    // Score movement is the primary swing. An asymmetric denial is included
    // as round impact because a blocked 10-gold wreck can decide the match
    // even though the denied coins never enter either treasury.
    const swing = Math.abs(
      tideGain + reefDenied - (reefGain + tideDenied),
    );
    if (!best || swing > best.swing) {
      best = {
        round,
        swing,
        tideGain,
        reefGain,
        tideDenied: tide?.denied ?? 0,
        reefDenied: reef?.denied ?? 0,
      };
    }
  }

  if (!best || best.swing <= 0) return null;
  const turning: SwingRound = best;
  const roundEvents = state.eventLog.filter(
    (event) => event.turnNumber === turning.round,
  );
  const kill = roundEvents.find(
    (event) => event.type === "ship_attacked" && event.data?.targetDestroyed,
  );
  if (kill) {
    const attacker = kill.data?.attackerType ?? "ship";
    const target = kill.data?.targetType ?? "ship";
    return {
      round: turning.round,
      text: `Round ${turning.round} turned when a ${attacker} broadside destroyed the enemy ${target}, producing a ${turning.swing}-gold swing.`,
    };
  }

  const denied = Math.max(turning.tideDenied, turning.reefDenied);
  if (denied > 0) {
    return {
      round: turning.round,
      text: `Round ${turning.round} turned when an interception denied ${denied} gold, producing a ${turning.swing}-gold swing.`,
    };
  }

  const row = history[turning.round - 1] ?? history.find((receipts) =>
    Object.values(receipts).some((receipt) => receipt.round === turning.round),
  );
  const salvage = Math.max(
    row?.[GAMBIT_TIDE]?.salvage ?? 0,
    row?.[GAMBIT_REEF]?.salvage ?? 0,
  );
  if (salvage > 0) {
    return {
      round: turning.round,
      text: `Round ${turning.round} turned when a wreck salvage paid ${salvage} gold, producing a ${turning.swing}-gold swing.`,
    };
  }

  const claim = roundEvents.find((event) => event.type === "territory_claimed");
  if (claim?.data?.coordinate) {
    return {
      round: turning.round,
      text: `Round ${turning.round} turned when ${claim.data.coordinate} was claimed, producing a ${turning.swing}-gold swing.`,
    };
  }

  const hit = roundEvents.find((event) => event.type === "ship_attacked");
  if (hit) {
    return {
      round: turning.round,
      text: `Round ${turning.round} turned when a broadside hit disrupted the round, producing a ${turning.swing}-gold swing.`,
    };
  }

  return {
    round: turning.round,
    text: `Round ${turning.round} produced the largest gold swing: Tide gained ${turning.tideGain} and Reef gained ${turning.reefGain}.`,
  };
}
