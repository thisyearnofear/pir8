import {
  startBlackwater,
  blackwaterScores,
  blackwaterRivalAction,
  blackwaterRoutes,
  blackwaterGuardedRoute,
  blackwaterLink,
  blackwaterDayNow,
  isValidBlackwaterDay,
  BLACKWATER_TIDE,
  BLACKWATER_REEF,
  BLACKWATER_ROUNDS,
  BLACKWATER_WRECK,
  BLACKWATER_PORT,
  BLACKWATER_RNG,
} from "@/lib/blackwater";
import { PirateGameManager } from "@/lib/pirateGameEngine";
import { canIntercept } from "@/lib/engine/weather";
import { stringToCoordinate } from "@/lib/engine/utils";
import type { GameAction, GameState } from "@/types/game";

const TIDE_FRIGATE = `${BLACKWATER_TIDE}_frigate_1`;
const TIDE_SLOOP = `${BLACKWATER_TIDE}_sloop_1`;
const REEF_SLOOP = `${BLACKWATER_REEF}_sloop_1`;
const REEF_FRIGATE = `${BLACKWATER_REEF}_frigate_1`;

function cell(state: GameState, coord: string) {
  const { x, y } = stringToCoordinate(coord);
  return state.gameMap.cells[x][y];
}

function act(state: GameState, partial: Partial<GameAction> & { player: string; type: GameAction["type"] }): GameState {
  const action: GameAction = {
    id: `bw_${state.turnNumber}_${partial.type}`,
    gameId: state.gameId,
    timestamp: 0,
    data: {},
    ...partial,
  };
  const res = PirateGameManager.processTurnAction(state, action, BLACKWATER_RNG);
  if (!res.success) throw new Error(`action failed: ${res.message}`);
  return res.updatedGameState;
}

/** Tide's turn resolves, then the scripted rival's turn runs the wrap. */
function finishTurn(state: GameState): GameState {
  return PirateGameManager.advanceTurn(state);
}
function rivalTurn(state: GameState): GameState {
  const order = blackwaterRivalAction(state);
  let next = state;
  if (order) {
    const res = PirateGameManager.processTurnAction(state, order, BLACKWATER_RNG);
    // An invalid scripted order is a hold, never a crash.
    if (res.success) next = res.updatedGameState;
  }
  return PirateGameManager.advanceTurn(next);
}
function playRound(state: GameState, action?: GameState): GameState {
  let s = action ?? state;
  s = finishTurn(s);
  return rivalTurn(s);
}

describe("blackwater scenario", () => {
  it("opens at 12:0 in trade winds, round 1, rules v2", () => {
    const s = startBlackwater();
    expect(s.rulesVersion).toBe(2);
    expect(s.scenario).toEqual({
      id: "blackwater",
      day: "blackwater",
      rounds: BLACKWATER_ROUNDS,
    });
    expect(blackwaterScores(s)).toEqual({ tide: 12, reef: 0 });
    expect(s.globalWeather).toMatchObject({ type: "trade_winds", duration: 1 });
    expect(s.turnNumber).toBe(1);
  });

  it("validates and rotates the daily chart", () => {
    expect(isValidBlackwaterDay("blackwater")).toBe(true);
    expect(isValidBlackwaterDay(blackwaterDayNow())).toBe(true);
    expect(isValidBlackwaterDay("2026-02-30")).toBe(false);
    expect(isValidBlackwaterDay("yesterday")).toBe(false);
    expect(() => startBlackwater("yesterday")).toThrow();
    expect(blackwaterGuardedRoute("blackwater")).toBe(BLACKWATER_WRECK);
    expect(blackwaterGuardedRoute("2026-12-20")).toBe(BLACKWATER_WRECK);
    expect(blackwaterGuardedRoute("2026-12-21")).toBe(BLACKWATER_PORT);
    expect(blackwaterLink()).toBe("/?voyage=blackwater");
    expect(blackwaterLink("2026-12-21")).toBe(
      "/?voyage=blackwater&day=2026-12-21",
    );
  });

  it("round 1 broadside sinks the picket sloop; trade winds pay 8/port", () => {
    let s = startBlackwater();
    s = act(s, {
      player: BLACKWATER_TIDE,
      type: "attack",
      data: { shipId: TIDE_FRIGATE, targetShipId: REEF_SLOOP },
    });
    s = playRound(s);
    const reefSloop = s.players
      .find((p) => p.publicKey === BLACKWATER_REEF)!
      .ships.find((sh) => sh.id === REEF_SLOOP)!;
    expect(reefSloop.health).toBe(0);
    // Tide: 12 + 8; Reef: 2 ports x 8.
    expect(blackwaterScores(s)).toEqual({ tide: 20, reef: 16 });
    expect(s.globalWeather).toMatchObject({ type: "storm", duration: 3 });
    expect(s.lastIncome?.[BLACKWATER_TIDE]).toMatchObject({
      round: 1,
      portRate: 8,
      gold: 8,
      crew: 2,
    });
    // The two scripted routes: storm-priced port payouts vs one-shot salvage.
    expect(blackwaterRoutes(s)).toEqual([
      { coordinate: BLACKWATER_PORT, name: "Port", gold: 4, blocked: 2 },
      { coordinate: BLACKWATER_WRECK, name: "Wreck", gold: 10, blocked: 0 },
    ]);
    cell(s, BLACKWATER_WRECK).type = "water";
    expect(blackwaterRoutes(s).map((r) => r.coordinate)).toEqual([
      BLACKWATER_PORT,
    ]);
  });

  it("canonical day: intercepted wreck loses, Tide 26 vs Reef 28", () => {
    let s = startBlackwater();
    s = playRound(
      act(s, {
        player: BLACKWATER_TIDE,
        type: "attack",
        data: { shipId: TIDE_FRIGATE, targetShipId: REEF_SLOOP },
      }),
    );
    s = playRound(
      act(s, {
        player: BLACKWATER_TIDE,
        type: "move_ship",
        data: { shipId: TIDE_SLOOP, toCoordinate: BLACKWATER_WRECK },
      }),
    );
    // Round 3: Tide claims the wreck; Reef's frigate intercepts it.
    s = act(s, {
      player: BLACKWATER_TIDE,
      type: "claim_territory",
      data: { shipId: TIDE_SLOOP, toCoordinate: BLACKWATER_WRECK },
    });
    expect(cell(s, BLACKWATER_WRECK).owner).toBe(BLACKWATER_TIDE);
    s = finishTurn(s);
    s = rivalTurn(s); // Reef orders the intercept here
    expect(s.turnNumber).toBe(4);
    // The wreck was consumed even though its payout was denied.
    expect(cell(s, BLACKWATER_WRECK)).toMatchObject({
      type: "water",
      owner: null,
    });
    expect(
      s.players.find((p) => p.publicKey === BLACKWATER_TIDE)!
        .controlledTerritories,
    ).not.toContain(BLACKWATER_WRECK);
    expect(s.lastIncome?.[BLACKWATER_TIDE]).toMatchObject({
      gold: 2,
      salvage: 0,
      denied: 10,
    });
    expect(s.intercepts).toEqual({});

    s = playRound(s); // round 4 hold
    expect(s.turnNumber).toBe(5);
    expect(s.gameStatus).toBe("completed");
    expect(blackwaterScores(s)).toEqual({ tide: 26, reef: 28 });
    expect(s.winner).toBe(BLACKWATER_REEF);
  });

  it("canonical day: unguarded port wins 30 vs 28", () => {
    let s = startBlackwater();
    s = playRound(
      act(s, {
        player: BLACKWATER_TIDE,
        type: "attack",
        data: { shipId: TIDE_FRIGATE, targetShipId: REEF_SLOOP },
      }),
    );
    s = playRound(
      act(s, {
        player: BLACKWATER_TIDE,
        type: "move_ship",
        data: { shipId: TIDE_SLOOP, toCoordinate: BLACKWATER_PORT },
      }),
    );
    s = playRound(
      act(s, {
        player: BLACKWATER_TIDE,
        type: "claim_territory",
        data: { shipId: TIDE_SLOOP, toCoordinate: BLACKWATER_PORT },
      }),
    );
    s = playRound(s); // round 4 hold
    expect(s.gameStatus).toBe("completed");
    expect(blackwaterScores(s)).toEqual({ tide: 30, reef: 28 });
    expect(s.winner).toBe(BLACKWATER_TIDE);
  });

  it("dated chart can guard the port instead — blockaded port draws 28:28", () => {
    let s = startBlackwater("2026-12-21"); // odd day: Reef guards the port
    s = playRound(
      act(s, {
        player: BLACKWATER_TIDE,
        type: "attack",
        data: { shipId: TIDE_FRIGATE, targetShipId: REEF_SLOOP },
      }),
    );
    s = playRound(
      act(s, {
        player: BLACKWATER_TIDE,
        type: "move_ship",
        data: { shipId: TIDE_SLOOP, toCoordinate: BLACKWATER_PORT },
      }),
    );
    s = act(s, {
      player: BLACKWATER_TIDE,
      type: "claim_territory",
      data: { shipId: TIDE_SLOOP, toCoordinate: BLACKWATER_PORT },
    });
    s = finishTurn(s);
    s = rivalTurn(s); // intercept lands on the port
    expect(s.lastIncome?.[BLACKWATER_TIDE]?.denied).toBe(2);
    s = playRound(s);
    expect(s.gameStatus).toBe("completed");
    expect(blackwaterScores(s)).toEqual({ tide: 28, reef: 28 });
    expect(s.winner).toBeUndefined(); // tied — no winner
  });

  it("dated chart: unguarded wreck route wins 36 vs 28, full round history", () => {
    let s = startBlackwater("2026-12-21"); // odd day: Reef guards the port
    s = playRound(
      act(s, {
        player: BLACKWATER_TIDE,
        type: "attack",
        data: { shipId: TIDE_FRIGATE, targetShipId: REEF_SLOOP },
      }),
    );
    s = playRound(
      act(s, {
        player: BLACKWATER_TIDE,
        type: "move_ship",
        data: { shipId: TIDE_SLOOP, toCoordinate: BLACKWATER_WRECK },
      }),
    );
    s = act(s, {
      player: BLACKWATER_TIDE,
      type: "claim_territory",
      data: { shipId: TIDE_SLOOP, toCoordinate: BLACKWATER_WRECK },
    });
    s = finishTurn(s);
    s = rivalTurn(s); // Reef's intercept lands on the port — the wreck is clear
    expect(s.lastIncome?.[BLACKWATER_TIDE]).toMatchObject({
      gold: 2,
      salvage: 10,
      denied: 0,
    });
    s = playRound(s); // round 4 hold
    expect(s.gameStatus).toBe("completed");
    expect(blackwaterScores(s)).toEqual({ tide: 36, reef: 28 });
    expect(s.winner).toBe(BLACKWATER_TIDE);

    // The closing ledger keeps one receipt row per settled round.
    expect(s.incomeHistory).toHaveLength(4);
    expect(s.incomeHistory?.[0]?.[BLACKWATER_TIDE]).toMatchObject({
      round: 1,
      gold: 8,
    });
    expect(s.incomeHistory?.[2]?.[BLACKWATER_TIDE]).toMatchObject({
      round: 3,
      salvage: 10,
    });
    expect(s.incomeHistory?.[3]?.[BLACKWATER_REEF]?.round).toBe(4);
  });
});

describe("intercept order validation", () => {
  it("admits only an in-range enemy route on the current captain's turn", () => {
    const s = startBlackwater();
    const tide = s.players[0]!;
    const reef = s.players[1]!;
    // Own turn, frigate in range of both routes, foreign cells.
    expect(canIntercept(s, tide, TIDE_FRIGATE, BLACKWATER_WRECK)).toBe(true);
    expect(canIntercept(s, tide, TIDE_FRIGATE, BLACKWATER_PORT)).toBe(true);
    // Sloop cannot intercept.
    expect(canIntercept(s, tide, TIDE_SLOOP, BLACKWATER_WRECK)).toBe(false);
    // Own port cannot be intercepted.
    expect(canIntercept(s, tide, TIDE_FRIGATE, "2,6")).toBe(false);
    // Out of range.
    expect(canIntercept(s, tide, TIDE_FRIGATE, "8,4")).toBe(false);
    // Water is not a route.
    expect(canIntercept(s, tide, TIDE_FRIGATE, "0,0")).toBe(false);
    // Bad coordinate forms — malformed input is refused, never a throw.
    expect(canIntercept(s, tide, TIDE_FRIGATE, "bad")).toBe(false);
    expect(canIntercept(s, tide, TIDE_FRIGATE, "5,4.5")).toBe(false);
    expect(canIntercept(s, tide, TIDE_FRIGATE, "5, 4")).toBe(false);
    expect(canIntercept(s, tide, TIDE_FRIGATE, "50,4")).toBe(false);
    // Not Reef's turn yet.
    expect(canIntercept(s, reef, REEF_FRIGATE, BLACKWATER_WRECK)).toBe(false);
    // One order per round.
    const ordered = {
      ...s,
      intercepts: { [BLACKWATER_TIDE]: BLACKWATER_PORT },
    };
    expect(
      canIntercept(ordered, tide, TIDE_FRIGATE, BLACKWATER_WRECK),
    ).toBe(false);
  });

  it("consumes a normal action and clears after the wrap", () => {
    let s = startBlackwater();
    s = act(s, {
      player: BLACKWATER_TIDE,
      type: "intercept_route",
      data: { shipId: TIDE_FRIGATE, toCoordinate: BLACKWATER_PORT },
    });
    expect(s.intercepts).toEqual({ [BLACKWATER_TIDE]: BLACKWATER_PORT });
    s = playRound(s);
    expect(s.intercepts).toEqual({});
  });
});

describe("rules v2 economy gates", () => {
  it("rejects manual collection and out-of-turn actions", () => {
    const s = startBlackwater();
    const collect = PirateGameManager.processTurnAction(
      s,
      {
        id: "c1",
        gameId: s.gameId,
        player: BLACKWATER_TIDE,
        type: "collect_resources",
        data: { shipId: TIDE_SLOOP },
        timestamp: 0,
      },
      BLACKWATER_RNG,
    );
    expect(collect.success).toBe(false);
    const offTurn = PirateGameManager.processTurnAction(
      s,
      {
        id: "c2",
        gameId: s.gameId,
        player: BLACKWATER_REEF,
        type: "intercept_route",
        data: { shipId: REEF_FRIGATE, toCoordinate: BLACKWATER_PORT },
        timestamp: 0,
      },
      BLACKWATER_RNG,
    );
    expect(offTurn.success).toBe(false);
  });
});
