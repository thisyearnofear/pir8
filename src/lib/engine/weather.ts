import {
  GameMap,
  GameState,
  Player,
  RoundIncome,
  TERRITORY_RESOURCE_GENERATION,
  WeatherEffect,
} from "../../types/game";
import { coordinateToString, stringToCoordinate } from "./utils";

/**
 * Until the upgraded program is deployed, on-chain games still pay the old
 * flat economy. Gate any on-chain port forecast on this flag; practice and
 * local simulation always use the new economy.
 */
export const CHAIN_WEATHER_ECONOMY =
  process.env['NEXT_PUBLIC_CHAIN_WEATHER_ECONOMY'] === 'true';

const WEATHER_PORT_GOLD = {
  calm: 6,
  trade_winds: 8,
  storm: 2,
  fog: 4,
} as const;

/** Gold yield per controlled port. Base 5 when no weather is active. */
export function portGold(weather?: WeatherEffect | null): number {
  return weather && weather.duration > 0
    ? (WEATHER_PORT_GOLD[weather.type] ?? 5)
    : 5;
}

/**
 * Normalize a raw on-chain weather_type + duration into a WeatherEffect.
 * Accepts Anchor object enums ({ tradeWinds: {} }) and plain strings
 * ("trade_winds" / "tradeWinds"). Unknown types or non-positive duration
 * return undefined (no active weather).
 */
export function weatherFromChain(
  raw: unknown,
  duration: number,
): WeatherEffect | undefined {
  if (!raw || !Number.isFinite(duration) || duration <= 0) return undefined;

  const key =
    typeof raw === "string"
      ? raw
      : typeof raw === "object"
        ? Object.keys(raw as Record<string, unknown>)[0] ?? ""
        : "";

  const normalized = key.replace(/([a-z])([A-Z])/g, "$1_$2").toLowerCase();
  if (
    normalized !== "calm" &&
    normalized !== "trade_winds" &&
    normalized !== "storm" &&
    normalized !== "fog"
  ) {
    return undefined;
  }

  return { type: normalized, duration, effect: {} };
}

/**
 * Is a raw on-chain GameMode the Voyage variant? Accepts Anchor's decoded
 * `{ voyage: { intercepts, queued } }` and the snake_case wire name.
 */
export function isVoyageMode(rawMode: unknown): boolean {
  const key =
    typeof rawMode === "object" && rawMode !== null
      ? Object.keys(rawMode as Record<string, unknown>)[0] ?? ""
      : String(rawMode ?? "");
  return key.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase() === "voyage";
}

/**
 * The forecast parked inside a Voyage mode until the next wrap, normalized
 * to a client WeatherEffect. Undefined when nothing is queued.
 */
export function voyageQueuedWeather(rawMode: unknown): WeatherEffect | undefined {
  if (!isVoyageMode(rawMode) || typeof rawMode !== "object" || rawMode === null) {
    return undefined;
  }
  const innerKey = Object.keys(rawMode as Record<string, unknown>)[0] ?? "";
  const inner = (rawMode as Record<string, unknown>)[innerKey] as
    | { queued?: { weatherType?: unknown; weather_type?: unknown; duration?: unknown } }
    | undefined;
  const queued = inner?.queued;
  if (!queued) return undefined;
  const duration = Number(queued.duration);
  return weatherFromChain(queued.weatherType ?? queued.weather_type, duration);
}

/**
 * Decode a Voyage mode's packed `intercepts: [u8;4]` into the client
 * `captain -> "x,y"` map. Each slot is `1 + x*10 + y` (0 = no order) for the
 * captain at that player index; values outside 1..100 are ignored.
 */
export function voyageIntercepts(
  rawMode: unknown,
  playerKeys: string[],
): Record<string, string> | undefined {
  if (!isVoyageMode(rawMode) || typeof rawMode !== "object" || rawMode === null) {
    return undefined;
  }
  const innerKey = Object.keys(rawMode as Record<string, unknown>)[0] ?? "";
  const inner = (rawMode as Record<string, unknown>)[innerKey] as
    | { intercepts?: ArrayLike<number> }
    | undefined;
  const packed = inner?.intercepts;
  if (!packed || typeof packed.length !== "number") return undefined;

  const orders: Record<string, string> = {};
  for (let i = 0; i < packed.length && i < playerKeys.length; i++) {
    const v = Number(packed[i]);
    const pk = playerKeys[i];
    if (!Number.isInteger(v) || v < 1 || v > 100 || pk === undefined) continue;
    const x = Math.floor((v - 1) / 10);
    const y = (v - 1) % 10;
    orders[pk] = `${x},${y}`;
  }
  return orders;
}

/**
 * Passive territory income for `owner` over one full round, computed from
 * actual map cell ownership (not the stale controlled_territories index).
 */
export function territoryIncome(
  map: GameMap,
  owner: string,
  weather?: WeatherEffect | null,
): { gold: number; crew: number; supplies: number; ports: number; territories: number } {
  const income = { gold: 0, crew: 0, supplies: 0, ports: 0, territories: 0 };
  if (!map?.cells) return income;

  for (const row of map.cells) {
    for (const cell of row) {
      if (!cell || cell.owner !== owner) continue;
      const generation = TERRITORY_RESOURCE_GENERATION[cell.type];
      if (!generation || Object.keys(generation).length === 0) continue;
      income.territories += 1;
      if (cell.type === "port") income.ports += 1;
      for (const [resource, amount] of Object.entries(generation)) {
        if (typeof amount !== "number") continue;
        if (resource === "gold" && cell.type === "port") {
          income.gold += portGold(weather);
        } else if (resource === "gold" || resource === "crew" || resource === "supplies") {
          income[resource] += amount;
        }
      }
    }
  }

  return income;
}

// ============================================================================
// RULES VERSION 2 — route settlement, interception, one-time salvage
// ============================================================================

const SALVAGE_GOLD = TERRITORY_RESOURCE_GENERATION.treasure.gold ?? 10;
const INTERCEPT_RANGE = 2;

function hasLivingShip(player: Player): boolean {
  return player.ships.some((s) => s.health > 0);
}

/**
 * Can `captain` order `shipId` to intercept the route at `coordinate` this
 * round? A frigate within two squares of a port or wreck it does not own may
 * be ordered once per round; the order is public and consumes the turn.
 */
export function canIntercept(
  state: GameState,
  captain: Player,
  shipId: string,
  coordinate: string,
): boolean {
  if (state.rulesVersion !== 2) return false;
  if (state.gameStatus !== "active") return false;
  if (!/^[0-9],[0-9]$/.test(coordinate)) return false;
  const current = state.players[state.currentPlayerIndex];
  if (!current || current.publicKey !== captain.publicKey) return false;
  if (!captain.isActive || !hasLivingShip(captain)) return false;
  if (state.intercepts?.[captain.publicKey]) return false;

  const ship = captain.ships.find(
    (s) => s.id === shipId && s.health > 0 && s.type === "frigate",
  );
  if (!ship) return false;

  const coord = stringToCoordinate(coordinate);
  const size = state.gameMap.size;
  if (
    !Number.isInteger(coord.x) ||
    !Number.isInteger(coord.y) ||
    coord.x < 0 ||
    coord.y < 0 ||
    coord.x >= size ||
    coord.y >= size ||
    coordinateToString(coord) !== coordinate
  ) {
    return false;
  }

  const cell = state.gameMap.cells[coord.x]?.[coord.y];
  if (!cell || (cell.type !== "port" && cell.type !== "treasure")) return false;
  if (cell.owner === captain.publicKey) return false;

  const dist = Math.max(
    Math.abs(coord.x - ship.position.x),
    Math.abs(coord.y - ship.position.y),
  );
  return dist <= INTERCEPT_RANGE;
}

/** Every intercepted coordinate, regardless of whose order it is. */
function deniedCoordinates(state: GameState): Set<string> {
  const denied = new Set<string>();
  if (!state.intercepts) return denied;
  for (const [captainKey, coordinate] of Object.entries(state.intercepts)) {
    const captain = state.players.find((p) => p.publicKey === captainKey);
    if (!captain || !captain.isActive || !hasLivingShip(captain)) continue;
    // Ownership comes from the live map, not the possibly-stale index.
    const coord = stringToCoordinate(coordinate);
    const owner = state.gameMap.cells[coord.x]?.[coord.y]?.owner;
    // Only an *opposing* order denies; your own intercept guards nothing.
    if (!owner || owner === captainKey) continue;
    denied.add(coordinate);
  }
  return denied;
}

/**
 * Settle one completed round under rules version 2, priced at the weather
 * that was active during it (the caller freezes `globalWeather` before
 * ticking). Pure: returns the parts of GameState that change.
 *
 * - Owned port: portGold gold + 2 crew. Owned island: 3 supplies.
 * - Owned wreck: 10 gold once — the cell reverts to water on the first
 *   settlement whether or not the payout is denied.
 * - An opposing captain's intercept order on that cell denies the gold only,
 *   never crew/supplies; multiple orders on one cell do not stack.
 * - Orders clear after the wrap; a per-captain RoundIncome receipt is kept.
 */
export function settleRoutes(
  state: GameState,
): Pick<GameState, "players" | "gameMap" | "lastIncome" | "intercepts"> {
  const portRate = portGold(state.globalWeather);
  const denied = deniedCoordinates(state);

  // First pass: which cells pay whom, and which wrecks are consumed.
  const payouts = new Map<string, RoundIncome>();
  const consumedWrecks = new Set<string>();
  for (const row of state.gameMap.cells) {
    for (const cell of row) {
      if (!cell?.owner) continue;
      const isPort = cell.type === "port";
      const isIsland = cell.type === "island";
      const isTreasure = cell.type === "treasure";
      if (!isPort && !isIsland && !isTreasure) continue;

      // Only active living captains earn — a dead or unknown owner leaves
      // the cell (and any wreck) untouched, matching the Rust settlement.
      const owner = state.players.find((p) => p.publicKey === cell.owner);
      if (!owner || !owner.isActive || !hasLivingShip(owner)) continue;

      const receipt =
        payouts.get(cell.owner) ??
        {
          round: state.turnNumber,
          portRate,
          gold: 0,
          crew: 0,
          supplies: 0,
          salvage: 0,
          denied: 0,
        };
      payouts.set(cell.owner, receipt);

      const intercepted = denied.has(cell.coordinate);
      if (isPort) {
        const amount = portRate;
        if (intercepted) receipt.denied += amount;
        else receipt.gold += amount;
        receipt.crew += TERRITORY_RESOURCE_GENERATION.port.crew ?? 2;
      } else if (isIsland) {
        receipt.supplies += TERRITORY_RESOURCE_GENERATION.island.supplies ?? 3;
      } else {
        consumedWrecks.add(cell.coordinate);
        const amount = SALVAGE_GOLD;
        if (intercepted) receipt.denied += amount;
        else receipt.salvage += amount;
      }
    }
  }

  const players = state.players.map((player) => {
    const receipt = payouts.get(player.publicKey);
    const earned =
      player.isActive && hasLivingShip(player) ? receipt : undefined;
    const controlledTerritories = player.controlledTerritories.filter(
      (c) => !consumedWrecks.has(c),
    );
    if (!earned) {
      return controlledTerritories.length === player.controlledTerritories.length
        ? player
        : { ...player, controlledTerritories };
    }
    return {
      ...player,
      controlledTerritories,
      resources: {
        ...player.resources,
        gold: player.resources.gold + earned.gold + earned.salvage,
        crew: player.resources.crew + earned.crew,
        supplies: player.resources.supplies + earned.supplies,
      },
    };
  });

  const gameMap: GameMap = {
    ...state.gameMap,
    cells: state.gameMap.cells.map((row) =>
      row.map((cell) =>
        cell && consumedWrecks.has(cell.coordinate)
          ? { ...cell, type: "water" as const, owner: null, resources: {} }
          : cell,
      ),
    ),
  };

  const lastIncome: Record<string, RoundIncome> = {};
  for (const player of state.players) {
    lastIncome[player.publicKey] =
      payouts.get(player.publicKey) ?? {
        round: state.turnNumber,
        portRate,
        gold: 0,
        crew: 0,
        supplies: 0,
        salvage: 0,
        denied: 0,
      };
  }

  return { players, gameMap, lastIncome, intercepts: {} };
}

export class WeatherEngine {
  /**
   * Applies weather effect modifiers to movement, combat, and resource collection
   */
  static applyWeatherModifiers(
    value: number,
    type: 'movement' | 'damage' | 'resource',
    weather: WeatherEffect
  ): number {
    if (!weather || !weather.effect) return value;

    const mod = type === 'movement' ? (weather.effect.movementModifier || 1) :
                type === 'damage' ? (weather.effect.damageModifier || 1) :
                type === 'resource' ? (weather.effect.resourceModifier || 1) : 1;

    return value * mod;
  }

  static isVisible(coordinate: string, weather: WeatherEffect): boolean {
    if (weather.type === 'fog') return false; // Add custom visibility logic
    return true;
  }
}
