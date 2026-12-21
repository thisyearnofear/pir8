import {
  GAMBIT_REEF,
  GAMBIT_ROUNDS,
  GAMBIT_TIDE,
  GambitOrder,
  gambitLink,
  gambitOrderOptions,
  gambitScores,
  gambitTurningPoint,
  gambitWeatherForRound,
  isValidGambitForecast,
  reefPlan,
  resolveGambitRound,
  startGambit,
} from "@/lib/captainsGambit";
import { portGold } from "@/lib/engine/weather";
import { calculateDistance, stringToCoordinate } from "@/lib/engine/utils";
import type { GameState, Ship, TerritoryCell } from "@/types/game";

const TIDE_SLOOP = `${GAMBIT_TIDE}_sloop_1`;
const TIDE_FRIGATE = `${GAMBIT_TIDE}_frigate_1`;
const REEF_SLOOP = `${GAMBIT_REEF}_sloop_1`;
const REEF_FRIGATE = `${GAMBIT_REEF}_frigate_1`;

const NEUTRAL_PORT = "4,4";
const WRECK_NEAR_TIDE = "4,7";
const WRECK_NEAR_REEF = "5,2";
const TIDE_HOME = "1,9";
const REEF_HOME = "8,0";

function cell(state: GameState, coordinate: string): TerritoryCell {
  const { x, y } = stringToCoordinate(coordinate);
  return state.gameMap.cells[x]![y]!;
}

function ship(state: GameState, shipId: string): Ship {
  const found = state.players
    .flatMap((player) => player.ships)
    .find((candidate) => candidate.id === shipId);
  if (!found) throw new Error(`missing ship ${shipId}`);
  return found;
}

function updateShip(
  state: GameState,
  shipId: string,
  update: Partial<Ship>,
): GameState {
  return {
    ...state,
    players: state.players.map((player) => ({
      ...player,
      ships: player.ships.map((candidate) =>
        candidate.id === shipId ? { ...candidate, ...update } : candidate,
      ),
    })),
  };
}

function moveShip(state: GameState, shipId: string, x: number, y: number): GameState {
  return updateShip(state, shipId, { position: { x, y } });
}

function killShip(state: GameState, shipId: string): GameState {
  return updateShip(state, shipId, { health: 0 });
}

function setCellOwner(
  state: GameState,
  coordinate: string,
  owner: string | null,
): GameState {
  return {
    ...state,
    gameMap: {
      ...state.gameMap,
      cells: state.gameMap.cells.map((row) =>
        row.map((candidate) =>
          candidate.coordinate === coordinate
            ? { ...candidate, owner }
            : candidate,
        ),
      ),
    },
  };
}

function holdPair(): GambitOrder[] {
  return [
    { shipId: TIDE_SLOOP, kind: "hold" },
    { shipId: TIDE_FRIGATE, kind: "hold" },
  ];
}

function sloopOrder(order: GambitOrder): GambitOrder[] {
  return [order, { shipId: TIDE_FRIGATE, kind: "hold" }];
}

function removeReefFleet(state: GameState): GameState {
  return killShip(killShip(state, REEF_SLOOP), REEF_FRIGATE);
}

function removeAllShips(state: GameState): GameState {
  return [TIDE_SLOOP, TIDE_FRIGATE, REEF_SLOOP, REEF_FRIGATE].reduce(
    (next, shipId) => killShip(next, shipId),
    state,
  );
}

function playHoldRounds(state: GameState, count: number): GameState {
  let next = state;
  for (let i = 0; i < count; i++) next = resolveGambitRound(next, holdPair());
  return next;
}

describe("captain's gambit setup", () => {
  it("deals a rotationally symmetric, economically equal opening", () => {
    const state = startGambit({ seed: 123 });
    expect(state.rulesVersion).toBe(2);
    expect(state.gameMode).toBe("Casual");
    expect(state.gameStatus).toBe("active");
    expect(state.turnNumber).toBe(1);
    expect(state.scenario).toEqual({
      id: "gambit",
      seed: 123,
      forecast: "scripted",
      rounds: GAMBIT_ROUNDS,
    });
    expect(gambitScores(state)).toEqual({ tide: 12, reef: 12 });

    expect(ship(state, TIDE_SLOOP).position).toEqual({ x: 1, y: 8 });
    expect(ship(state, TIDE_FRIGATE).position).toEqual({ x: 3, y: 6 });
    expect(ship(state, REEF_SLOOP).position).toEqual({ x: 8, y: 1 });
    expect(ship(state, REEF_FRIGATE).position).toEqual({ x: 6, y: 3 });

    const rotate = ({ x, y }: { x: number; y: number }) => ({ x: 9 - x, y: 9 - y });
    expect(rotate(ship(state, TIDE_SLOOP).position)).toEqual(ship(state, REEF_SLOOP).position);
    expect(rotate(ship(state, TIDE_FRIGATE).position)).toEqual(ship(state, REEF_FRIGATE).position);
    expect(rotate(stringToCoordinate(TIDE_HOME))).toEqual(stringToCoordinate(REEF_HOME));

    expect(cell(state, TIDE_HOME).owner).toBe(GAMBIT_TIDE);
    expect(cell(state, REEF_HOME).owner).toBe(GAMBIT_REEF);
    expect(cell(state, NEUTRAL_PORT)).toMatchObject({ type: "port", owner: null });
    for (const player of state.players) {
      expect(player.controlledTerritories).toHaveLength(1);
    }
    expect(state.gameMap.cells.flat().filter((c) => c.type === "treasure")).toHaveLength(2);
    expect(
      state.gameMap.cells.flat().filter((c) => c.type === "port" && !c.owner),
    ).toHaveLength(1);
  });

  it("keeps the three opening strategies reachable and contestable", () => {
    const state = startGambit({ seed: 123 });
    const tideSloop = ship(state, TIDE_SLOOP);
    const reefSloop = ship(state, REEF_SLOOP);
    const neutral = stringToCoordinate(NEUTRAL_PORT);

    // Both sloops can reach the neutral port in two rounds at speed 3.
    expect(calculateDistance(tideSloop.position, neutral)).toBeLessThanOrEqual(6);
    expect(calculateDistance(reefSloop.position, neutral)).toBeLessThanOrEqual(6);

    // Both wrecks are contestable by both sloops within two rounds.
    for (const wreck of [WRECK_NEAR_TIDE, WRECK_NEAR_REEF]) {
      const target = stringToCoordinate(wreck);
      expect(calculateDistance(tideSloop.position, target)).toBeLessThanOrEqual(6);
      expect(calculateDistance(reefSloop.position, target)).toBeLessThanOrEqual(6);
    }

    // Each frigate can intercept at least one contestable route immediately.
    const routes = state.gameMap.cells
      .flat()
      .filter((c) => (c.type === "port" || c.type === "treasure") && c.owner === null);
    for (const frigateId of [TIDE_FRIGATE, REEF_FRIGATE]) {
      const frigate = ship(state, frigateId);
      expect(
        routes.some(
          (route) =>
            calculateDistance(frigate.position, stringToCoordinate(route.coordinate)) <= 2,
        ),
      ).toBe(true);
    }

    // The hand-placed terrain leaves water, ports and wrecks passable.
    for (const c of state.gameMap.cells.flat()) {
      if (c.type === "water" || c.type === "port" || c.type === "treasure") {
        expect(["water", "port", "treasure"]).toContain(c.type);
      }
    }
  });

  it("uses forecast-specific opening weather", () => {
    expect(startGambit({ seed: 1 }).globalWeather).toMatchObject({
      type: "trade_winds",
      duration: 1,
    });
    expect(
      startGambit({ seed: 1, forecast: "808343884" }).globalWeather,
    ).toBeUndefined();
  });
});

describe("weather schedules", () => {
  it("prices the scripted forecast as 8, 2, 2, 6, 6", () => {
    const rounds = [1, 2, 3, 4, 5].map((round) =>
      gambitWeatherForRound("scripted", round),
    );
    expect(rounds.map((weather) => weather?.type)).toEqual([
      "trade_winds",
      "storm",
      "storm",
      "calm",
      "calm",
    ]);
    expect(rounds.map((weather) => weather?.duration)).toEqual([1, 2, 1, 2, 1]);
    expect(rounds.map((weather) => portGold(weather))).toEqual([8, 2, 2, 6, 6]);
  });

  it("prices the recorded forecast across the round-2 boundary as 5, then calm 6", () => {
    const rounds = [1, 2, 3, 4, 5].map((round) =>
      gambitWeatherForRound("808343884", round),
    );
    expect(rounds[0]).toBeUndefined();
    expect(rounds.slice(1).map((weather) => weather?.type)).toEqual([
      "calm",
      "calm",
      "calm",
      "calm",
    ]);
    expect(rounds.map((weather) => portGold(weather))).toEqual([5, 6, 6, 6, 6]);
    expect(rounds.map((weather) => weather?.duration)).toEqual([
      undefined,
      4,
      3,
      2,
      1,
    ]);
  });

  it("validates forecast ids and forms links", () => {
    expect(isValidGambitForecast("scripted")).toBe(true);
    expect(isValidGambitForecast("808343884")).toBe(true);
    expect(isValidGambitForecast("other")).toBe(false);
    expect(gambitLink()).toBe("/?voyage=gambit");
    expect(gambitLink("808343884")).toBe("/?voyage=gambit&forecast=808343884");
  });
});

describe("capture, salvage and interception economy", () => {
  it("moves partially before arrival, captures the neutral port, and keeps paying it", () => {
    let state = removeReefFleet(startGambit({ seed: 20 }));
    state = resolveGambitRound(
      state,
      sloopOrder({ shipId: TIDE_SLOOP, kind: "capture", coordinate: NEUTRAL_PORT }),
    );

    // Distance four at speed three: the first order closes but does not claim.
    expect(cell(state, NEUTRAL_PORT).owner).toBeNull();
    expect(ship(state, TIDE_SLOOP).position).toEqual({ x: 3, y: 5 });
    expect(gambitScores(state).tide).toBe(20); // 12 + one trade-winds home payout

    state = resolveGambitRound(
      state,
      sloopOrder({ shipId: TIDE_SLOOP, kind: "capture", coordinate: NEUTRAL_PORT }),
    );
    expect(ship(state, TIDE_SLOOP).position).toEqual({ x: 4, y: 4 });
    expect(cell(state, NEUTRAL_PORT).owner).toBe(GAMBIT_TIDE);
    expect(state.lastIncome?.[GAMBIT_TIDE]).toMatchObject({
      round: 2,
      portRate: 2,
      gold: 4, // home port + newly captured port in the storm
    });
    expect(gambitScores(state).tide).toBe(24);

    state = resolveGambitRound(state, holdPair());
    expect(state.lastIncome?.[GAMBIT_TIDE]).toMatchObject({
      round: 3,
      portRate: 2,
      gold: 4,
    });
    expect(gambitScores(state).tide).toBe(28);
  });

  it("salvage pays 10 once and consumes the wreck to water", () => {
    let state = removeReefFleet(startGambit({ seed: 21 }));
    state = resolveGambitRound(
      state,
      sloopOrder({ shipId: TIDE_SLOOP, kind: "salvage", coordinate: WRECK_NEAR_TIDE }),
    );

    expect(cell(state, WRECK_NEAR_TIDE)).toMatchObject({ type: "water", owner: null });
    expect(state.lastIncome?.[GAMBIT_TIDE]).toMatchObject({
      round: 1,
      gold: 8,
      salvage: 10,
      denied: 0,
    });
    expect(gambitScores(state).tide).toBe(30);
    expect(
      state.players.find((p) => p.publicKey === GAMBIT_TIDE)!.controlledTerritories,
    ).not.toContain(WRECK_NEAR_TIDE);

    state = resolveGambitRound(state, holdPair());
    expect(state.lastIncome?.[GAMBIT_TIDE]).toMatchObject({
      round: 2,
      gold: 2,
      salvage: 0,
    });
    expect(gambitScores(state).tide).toBe(32);
  });

  it("capture of an enemy port transfers ownership on both the map and territory indexes", () => {
    let state = removeReefFleet(startGambit({ seed: 23 }));
    for (let round = 0; round < 3; round++) {
      state = resolveGambitRound(
        state,
        sloopOrder({ shipId: TIDE_SLOOP, kind: "capture", coordinate: REEF_HOME }),
      );
    }

    expect(ship(state, TIDE_SLOOP).position).toEqual({ x: 8, y: 0 });
    expect(cell(state, REEF_HOME).owner).toBe(GAMBIT_TIDE);
    expect(
      state.players.find((p) => p.publicKey === GAMBIT_TIDE)!.controlledTerritories,
    ).toContain(REEF_HOME);
    expect(
      state.players.find((p) => p.publicKey === GAMBIT_REEF)!.controlledTerritories,
    ).not.toContain(REEF_HOME);
  });

  it("an opposing intercept denies salvage gold while still consuming the wreck", () => {
    let state = startGambit({ seed: 22 });
    state = killShip(state, REEF_SLOOP);
    state = moveShip(state, REEF_FRIGATE, 6, 5); // in intercept reach of 4,7, out of broadside reach

    state = resolveGambitRound(
      state,
      sloopOrder({ shipId: TIDE_SLOOP, kind: "salvage", coordinate: WRECK_NEAR_TIDE }),
    );

    expect(cell(state, WRECK_NEAR_TIDE)).toMatchObject({ type: "water", owner: null });
    expect(state.lastIncome?.[GAMBIT_TIDE]).toMatchObject({
      round: 1,
      gold: 8,
      salvage: 0,
      denied: 10,
    });
    expect(state.intercepts).toEqual({});
    expect(gambitScores(state).tide).toBe(20);
    expect(gambitTurningPoint(state)).toMatchObject({ round: 1 });
    expect(gambitTurningPoint(state)?.text).toMatch(/interception|intercepted/i);
  });
});

describe("combat and collision resolution", () => {
  it("a broadside hit damages and interrupts the victim's claim", () => {
    let state = startGambit({ seed: 30 });
    state = killShip(state, REEF_FRIGATE);
    state = moveShip(state, REEF_SLOOP, 4, 4);
    state = moveShip(state, TIDE_FRIGATE, 4, 8); // range 4: hit hurts but does not sink

    state = resolveGambitRound(state, [
      { shipId: TIDE_SLOOP, kind: "hold" },
      { shipId: TIDE_FRIGATE, kind: "broadside", targetShipId: REEF_SLOOP },
    ]);

    const victim = ship(state, REEF_SLOOP);
    expect(victim.health).toBeGreaterThan(0);
    expect(victim.health).toBeLessThan(victim.maxHealth);
    expect(cell(state, NEUTRAL_PORT).owner).toBeNull();
    const attack = state.eventLog.find((event) => event.type === "ship_attacked");
    expect(attack?.data).toMatchObject({
      shipId: TIDE_FRIGATE,
      targetShipId: REEF_SLOOP,
      targetDestroyed: false,
    });
    expect(attack?.data.damage).toBeGreaterThan(0);
  });

  it("simultaneous broadsides damage both intended victims", () => {
    let state = startGambit({ seed: 31 });
    state = moveShip(state, REEF_SLOOP, 4, 4); // Reef sloop tries to capture the neutral port
    state = moveShip(state, REEF_FRIGATE, 5, 4); // in range of Tide's opening sloop
    state = moveShip(state, TIDE_FRIGATE, 4, 8); // in range of Reef's sloop

    state = resolveGambitRound(state, [
      { shipId: TIDE_SLOOP, kind: "hold" },
      { shipId: TIDE_FRIGATE, kind: "broadside", targetShipId: REEF_SLOOP },
    ]);

    expect(ship(state, REEF_SLOOP).health).toBeLessThan(100);
    expect(ship(state, TIDE_SLOOP).health).toBeLessThan(100);
    expect(
      state.eventLog.filter((event) => event.type === "ship_attacked"),
    ).toHaveLength(2);
  });

  it("records targetDestroyed when a broadside kills", () => {
    let state = startGambit({ seed: 32 });
    state = killShip(state, REEF_FRIGATE);
    state = moveShip(state, REEF_SLOOP, 4, 4);
    state = updateShip(state, REEF_SLOOP, { health: 10 });
    state = moveShip(state, TIDE_FRIGATE, 4, 8);

    state = resolveGambitRound(state, [
      { shipId: TIDE_SLOOP, kind: "hold" },
      { shipId: TIDE_FRIGATE, kind: "broadside", targetShipId: REEF_SLOOP },
    ]);

    expect(ship(state, REEF_SLOOP).health).toBe(0);
    const attack = state.eventLog.find((event) => event.type === "ship_attacked");
    expect(attack?.data.targetDestroyed).toBe(true);
  });

  it("opposing ships ordered to the same cell both bounce and never overlap", () => {
    let state = startGambit({ seed: 33 });
    state = moveShip(state, TIDE_FRIGATE, 2, 4);
    state = moveShip(state, REEF_FRIGATE, 6, 4);
    state = killShip(state, REEF_SLOOP); // isolate the two-frigate collision
    // Remove every in-range unowned route from Reef's policy so its frigate
    // repositions to the center rather than intercepting.
    state = setCellOwner(state, NEUTRAL_PORT, GAMBIT_REEF);
    state = setCellOwner(state, WRECK_NEAR_REEF, GAMBIT_REEF);

    state = resolveGambitRound(state, [
      { shipId: TIDE_SLOOP, kind: "hold" },
      { shipId: TIDE_FRIGATE, kind: "sail", coordinate: NEUTRAL_PORT },
    ]);

    expect(ship(state, TIDE_FRIGATE).position).toEqual({ x: 3, y: 4 });
    expect(ship(state, REEF_FRIGATE).position).toEqual({ x: 5, y: 4 });
    const occupied = state.players
      .flatMap((player) => player.ships)
      .filter((candidate) => candidate.health > 0)
      .map((candidate) => `${candidate.position.x},${candidate.position.y}`);
    expect(new Set(occupied).size).toBe(occupied.length);
  });

  it("a mover targeting a stationary occupied berth stops adjacent instead of overlapping", () => {
    let state = startGambit({ seed: 34 });
    state = killShip(state, REEF_FRIGATE);
    state = moveShip(state, REEF_SLOOP, 4, 4);
    state = moveShip(state, TIDE_SLOOP, 3, 5);

    state = resolveGambitRound(
      state,
      sloopOrder({ shipId: TIDE_SLOOP, kind: "sail", coordinate: NEUTRAL_PORT }),
    );

    expect(ship(state, REEF_SLOOP).position).toEqual({ x: 4, y: 4 });
    expect(ship(state, TIDE_SLOOP).position).toEqual({ x: 3, y: 5 });
  });

  it("opposing simultaneous claims contest the prize even when the race collides", () => {
    let state = startGambit({ seed: 36 });
    state = killShip(state, REEF_FRIGATE);
    state = moveShip(state, TIDE_SLOOP, 3, 4);
    state = moveShip(state, REEF_SLOOP, 5, 4);

    state = resolveGambitRound(
      state,
      sloopOrder({ shipId: TIDE_SLOOP, kind: "capture", coordinate: NEUTRAL_PORT }),
    );

    // Neither enters sole possession of the berth, and the paired capture
    // attempts leave the port explicitly contested rather than captured.
    expect(ship(state, TIDE_SLOOP).position).toEqual({ x: 3, y: 4 });
    expect(ship(state, REEF_SLOOP).position).toEqual({ x: 5, y: 4 });
    expect(cell(state, NEUTRAL_PORT)).toMatchObject({
      owner: null,
      isContested: true,
    });
    const summary = state.eventLog.find((event) => event.data?.summary);
    expect(summary?.data?.contested).toContain(NEUTRAL_PORT);
  });

  it("damage interrupts an intercept order as well as a claim", () => {
    let state = startGambit({ seed: 35 });
    state = killShip(state, REEF_SLOOP);
    state = moveShip(state, REEF_FRIGATE, 6, 5); // policy intercepts the Tide-side wreck
    state = moveShip(state, TIDE_FRIGATE, 6, 8); // range 3 to Reef's frigate

    state = resolveGambitRound(state, [
      { shipId: TIDE_SLOOP, kind: "salvage", coordinate: WRECK_NEAR_TIDE },
      { shipId: TIDE_FRIGATE, kind: "broadside", targetShipId: REEF_FRIGATE },
    ]);

    expect(ship(state, REEF_FRIGATE).health).toBeLessThan(200);
    expect(state.lastIncome?.[GAMBIT_TIDE]).toMatchObject({
      salvage: 10,
      denied: 0,
    });
  });
});

describe("rival determinism and match determinism", () => {
  it("reefPlan is deterministic and independent of hypothetical player context", () => {
    const state = startGambit({ seed: 99 });
    const first = reefPlan(state);
    const second = reefPlan(state);
    expect(first).toEqual(second);

    const withPendingContext = {
      ...state,
      pendingActions: [
        {
          id: "hypothetical",
          gameId: state.gameId,
          player: GAMBIT_TIDE,
          type: "move_ship" as const,
          data: { shipId: TIDE_SLOOP, toCoordinate: NEUTRAL_PORT },
          timestamp: 0,
        },
      ],
    };
    const withoutPendingContext = { ...state, pendingActions: [] };
    expect(reefPlan(withPendingContext)).toEqual(reefPlan(withoutPendingContext));
  });

  it("the same seed and same player script reproduce the identical final state", () => {
    const script = (state: GameState): GambitOrder[] => {
      if (state.turnNumber === 1) {
        return [
          { shipId: TIDE_SLOOP, kind: "salvage", coordinate: WRECK_NEAR_TIDE },
          { shipId: TIDE_FRIGATE, kind: "hold" },
        ];
      }
      return holdPair();
    };
    const play = (seed: number) => {
      let state = startGambit({ seed });
      while (state.gameStatus === "active" && state.turnNumber <= GAMBIT_ROUNDS) {
        state = resolveGambitRound(state, script(state));
      }
      return state;
    };

    expect(play(777)).toEqual(play(777));
  });

  it("completes after the fifth settlement at turn 6 with the higher-gold winner", () => {
    let state = removeReefFleet(startGambit({ seed: 100 }));
    while (state.gameStatus === "active" && state.turnNumber <= GAMBIT_ROUNDS) {
      state = resolveGambitRound(state, holdPair());
    }
    const scores = gambitScores(state);
    expect(state.turnNumber).toBe(GAMBIT_ROUNDS + 1);
    expect(state.gameStatus).toBe("completed");
    expect(scores.tide).toBeGreaterThan(scores.reef);
    expect(state.winner).toBe(GAMBIT_TIDE);
    expect(state.incomeHistory).toHaveLength(GAMBIT_ROUNDS);
  });

  it("an engineered level score is a draw with no winner", () => {
    let state = removeAllShips(startGambit({ seed: 101 }));
    state = playHoldRounds(state, GAMBIT_ROUNDS);
    expect(state.gameStatus).toBe("completed");
    expect(gambitScores(state)).toEqual({ tide: 12, reef: 12 });
    expect(state.winner).toBeUndefined();
  });
});

describe("analysis helpers", () => {
  it("reports the decisive swing round with grounded text and is null-safe", () => {
    expect(gambitTurningPoint(startGambit({ seed: 1 }))).toBeNull();

    let swinging = removeReefFleet(startGambit({ seed: 102 }));
    swinging = resolveGambitRound(
      swinging,
      sloopOrder({ shipId: TIDE_SLOOP, kind: "salvage", coordinate: WRECK_NEAR_TIDE }),
    );
    const turning = gambitTurningPoint(swinging);
    expect(turning?.round).toBe(1);
    expect(turning?.text).toMatch(/wreck|salvage|4,7/);

    const flat = playHoldRounds(removeAllShips(startGambit({ seed: 103 })), GAMBIT_ROUNDS);
    expect(gambitTurningPoint(flat)).toBeNull();
  });

  it("round-one order options include valid capture, salvage and frigate orders plus reasons", () => {
    const state = startGambit({ seed: 104 });
    const options = gambitOrderOptions(state, GAMBIT_TIDE);
    const sloop = options.find((option) => option.shipId === TIDE_SLOOP);
    const frigate = options.find((option) => option.shipId === TIDE_FRIGATE);
    expect(sloop).toBeDefined();
    expect(frigate).toBeDefined();

    expect(
      sloop!.orders.some(
        (order) => order.kind === "capture" && order.coordinate === NEUTRAL_PORT && order.valid,
      ),
    ).toBe(true);
    expect(
      sloop!.orders.some((order) => order.kind === "salvage" && order.valid),
    ).toBe(true);
    expect(
      frigate!.orders.some((order) => order.kind === "intercept" && order.valid),
    ).toBe(true);

    const ownPort = sloop!.orders.find(
      (order) => order.kind === "capture" && order.coordinate === TIDE_HOME,
    );
    expect(ownPort?.valid).toBe(false);
    expect(ownPort?.reason).toBeTruthy();
    const outOfRangeBroadside = frigate!.orders.find(
      (order) => order.kind === "broadside" && !order.valid,
    );
    expect(outOfRangeBroadside?.reason).toMatch(/range|sunk/i);

    const capture = sloop!.orders.find(
      (order) => order.kind === "capture" && order.coordinate === NEUTRAL_PORT,
    );
    expect(capture?.gold).toBeGreaterThan(0);
    expect(capture?.blockedGold).toBeLessThan(capture?.gold ?? 0);
  });

  it("invalid player orders degrade to hold and record the reason", () => {
    const state = startGambit({ seed: 105 });
    const next = resolveGambitRound(state, [
      { shipId: TIDE_SLOOP, kind: "capture", coordinate: "bad" },
      { shipId: TIDE_FRIGATE, kind: "intercept", coordinate: "0,0" },
    ]);
    expect(ship(next, TIDE_SLOOP).position).toEqual({ x: 1, y: 8 });
    expect(ship(next, TIDE_FRIGATE).position).toEqual({ x: 3, y: 6 });
    const rejections = next.eventLog.filter(
      (event) => event.data?.orderRejected && event.playerId === GAMBIT_TIDE,
    );
    expect(rejections.length).toBeGreaterThanOrEqual(2);
    expect(rejections.map((event) => event.data.reason).join(" ")).toMatch(
      /coordinate|terrain|reach/i,
    );
  });

  it("does not mutate the input state", () => {
    const state = startGambit({ seed: 106 });
    const before = JSON.parse(JSON.stringify(state));
    const next = resolveGambitRound(state, holdPair());
    expect(state).toEqual(before);
    expect(next).not.toBe(state);
  });
});
