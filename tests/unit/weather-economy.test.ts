/**
 * Weather/economy vertical slice:
 * - port gold table (Calm 6, Trade winds 8, Storm 2, Fog 4; base 5)
 * - territoryIncome sums per actual cell owner (enemy ports excluded)
 * - weatherFromChain normalizes Anchor object enums and strings
 * - onChainToGameState maps globalWeather from a realistic account blob
 * - advanceTurn pays passive income exactly once per full round
 */
import {
  portGold,
  settleRoutes,
  territoryIncome,
  voyageIntercepts,
  voyageQueuedWeather,
  weatherFromChain,
} from "@/lib/engine/weather";
import { onChainToGameState } from "@/lib/client/typeAdapters";
import { mapOnChainToLocal } from "@/utils/helpers";
import { PirateGameManager } from "@/lib/pirateGameEngine";
import { GameMap } from "@/types/game";

const OWNER = "player_one";
const ENEMY = "player_two";

function makeMap(): GameMap {
  const size = 10;
  const cells = Array.from({ length: size }, (_, x) =>
    Array.from({ length: size }, (_, y) => ({
      coordinate: `${x},${y}`,
      type: "water" as const,
      owner: null,
      resources: {},
      isContested: false,
    })),
  );
  const set = (x: number, y: number, type: any, owner: string | null) => {
    cells[x]![y] = { coordinate: `${x},${y}`, type, owner, resources: {}, isContested: false };
  };
  set(0, 0, "port", OWNER);        // port: crew 2 + weather-priced gold
  set(1, 0, "treasure", OWNER);    // treasure: gold 10
  set(2, 0, "island", OWNER);      // island: supplies 3
  set(3, 0, "port", ENEMY);        // enemy port: never in owner's income
  set(4, 0, "port", null);         // neutral port: unowned
  // Extra unclaimed valuables keep the fixture below the 50% territory victory line
  set(5, 0, "treasure", null);
  set(6, 0, "island", null);
  set(7, 0, "port", null);
  return { cells, size };
}

describe("portGold", () => {
  test("base rate when no weather or zero duration", () => {
    expect(portGold(null)).toBe(5);
    expect(portGold(undefined)).toBe(5);
    expect(portGold({ type: "storm", duration: 0, effect: {} })).toBe(5);
  });

  test("active weather table", () => {
    expect(portGold({ type: "calm", duration: 2, effect: {} })).toBe(6);
    expect(portGold({ type: "trade_winds", duration: 3, effect: {} })).toBe(8);
    expect(portGold({ type: "storm", duration: 1, effect: {} })).toBe(2);
    expect(portGold({ type: "fog", duration: 2, effect: {} })).toBe(4);
  });
});

describe("territoryIncome", () => {
  const map = makeMap();

  test("base rates: 10 treasure + 5 port gold, 2 crew, 3 supplies", () => {
    expect(territoryIncome(map, OWNER, null)).toEqual({
      gold: 15, crew: 2, supplies: 3, ports: 1, territories: 3,
    });
  });

  test("weather-priced port gold, same crew/supplies", () => {
    const cases: Array<[any, number]> = [
      [{ type: "calm", duration: 2, effect: {} }, 16],
      [{ type: "trade_winds", duration: 2, effect: {} }, 18],
      [{ type: "storm", duration: 2, effect: {} }, 12],
      [{ type: "fog", duration: 2, effect: {} }, 14],
    ];
    for (const [weather, gold] of cases) {
      const inc = territoryIncome(map, OWNER, weather);
      expect(inc.gold).toBe(gold);
      expect(inc.crew).toBe(2);
      expect(inc.supplies).toBe(3);
    }
  });

  test("enemy port pays the enemy, not the owner", () => {
    const inc = territoryIncome(map, ENEMY, { type: "storm", duration: 1, effect: {} });
    expect(inc).toEqual({ gold: 2, crew: 2, supplies: 0, ports: 1, territories: 1 });
  });
});

describe("weatherFromChain", () => {
  test("Anchor object enums and strings both normalize", () => {
    expect(weatherFromChain({ tradeWinds: {} }, 3)).toEqual({
      type: "trade_winds", duration: 3, effect: {},
    });
    expect(weatherFromChain({ storm: {} }, 1)?.type).toBe("storm");
    expect(weatherFromChain("tradeWinds", 2)?.type).toBe("trade_winds");
    expect(weatherFromChain("trade_winds", 2)?.type).toBe("trade_winds");
    expect(weatherFromChain("calm", 4)?.type).toBe("calm");
    expect(weatherFromChain("fog", 2)?.type).toBe("fog");
  });

  test("unknown or zero duration is invalid", () => {
    expect(weatherFromChain("hurricane", 2)).toBeUndefined();
    expect(weatherFromChain({ weird: {} }, 2)).toBeUndefined();
    expect(weatherFromChain("storm", 0)).toBeUndefined();
    expect(weatherFromChain(null, 2)).toBeUndefined();
  });
});

describe("onChainToGameState weather", () => {
  test("maps globalWeather from a real Anchor-shaped account", () => {
    const chain: any = {
      gameId: 42,
      authority: "auth",
      status: { active: {} },
      mode: { casual: {} },
      playerCount: 2,
      currentPlayerIndex: 1,
      turnNumber: 7,
      createdAt: 0,
      startedAt: 0,
      completedAt: null,
      winner: null,
      weatherType: { tradeWinds: {} },
      weatherDuration: 3,
      bump: 255,
      players: [
        {
          pubkey: "p1key",
          resources: { gold: 100, crew: 10, cannons: 5, supplies: 20 },
          ships: [
            {
              id: "s1",
              shipType: { frigate: {} },
              health: 200,
              maxHealth: 200,
              attack: 40,
              defense: 25,
              speed: 2,
              positionX: 1,
              positionY: 2,
              lastActionTurn: 0,
            },
          ],
          controlledTerritories: ["0,0"],
          totalScore: 0,
          isActive: true,
          scanCharges: 3,
          scannedCoordinates: [],
          speedBonusAccumulated: 0,
          averageDecisionTimeMs: 0,
          totalMoves: 0,
        },
      ],
      territoryMap: Array.from({ length: 100 }, (_, i) => ({
        cellType: i === 0 ? { port: {} } : { water: {} },
        owner: i === 0 ? "p1key" : null,
      })),
    };

    const state = onChainToGameState(chain);
    expect(state.globalWeather).toEqual({
      type: "trade_winds", duration: 3, effect: {},
    });
    expect(state.gameStatus).toBe("active");
    expect(state.gameMode).toBe("Casual");
    expect(state.players[0].ships[0].type).toBe("frigate");
    expect(state.gameMap.cells[0][0].type).toBe("port");
    expect(state.gameMap.cells[0][0].owner).toBe("p1key");
  });

  test("expired chain weather maps to undefined", () => {
    const chain: any = {
      gameId: 1, status: { active: {} }, mode: { casual: {} },
      playerCount: 2, currentPlayerIndex: 0, turnNumber: 1,
      winner: null, weatherType: { storm: {} }, weatherDuration: 0,
      players: [], territoryMap: [],
    };
    expect(onChainToGameState(chain).globalWeather).toBeUndefined();
  });
});

describe("advanceTurn passive income", () => {
  function makePlayer(key: string): any {
    return {
      publicKey: key,
      resources: { gold: 0, crew: 0, cannons: 0, supplies: 0, wood: 0, rum: 0 },
      ships: [
        {
          id: `${key}_s`, type: "sloop", health: 100, maxHealth: 100,
          attack: 20, defense: 10, speed: 3, position: { x: 8, y: 8 },
          resources: { gold: 0, crew: 0, cannons: 0, supplies: 0, wood: 0, rum: 0 },
          ability: { name: "a", description: "", cooldown: 0, currentCooldown: 0, isReady: true, type: "offensive" },
          activeEffects: [],
        },
      ],
      controlledTerritories: [],
      totalScore: 0,
      isActive: true,
      scanCharges: 3,
      scannedCoordinates: [],
      speedBonusAccumulated: 0,
      averageDecisionTimeMs: 0,
      totalMoves: 0,
      consecutiveAttacks: 0,
      lastActionWasAttack: false,
    };
  }

  function makeState(): any {
    const map = makeMap();
    return {
      gameId: "wx",
      gameMode: "Casual",
      players: [makePlayer(OWNER), makePlayer(ENEMY)],
      currentPlayerIndex: 0,
      gameMap: map,
      gameStatus: "active",
      turnNumber: 1,
      currentPhase: "movement",
      pendingActions: [],
      eventLog: [],
      globalWeather: { type: "storm", duration: 1, effect: {} },
    };
  }

  test("income paid exactly once on wrap, priced by outgoing weather, then expires", () => {
    let state = makeState();

    // Player 0 -> 1: mid-round, no income yet.
    state = PirateGameManager.advanceTurn(state);
    expect(state.currentPlayerIndex).toBe(1);
    expect(state.players[0].resources.gold).toBe(0);
    expect(state.players[1].resources.gold).toBe(0);
    expect(state.globalWeather.duration).toBe(1);

    // Player 1 -> 0: full round wrap. Storm port pays 2g/2c; island 3s; treasure 10g.
    const randSpy = jest.spyOn(Math, "random").mockReturnValue(0.99);
    try {
      state = PirateGameManager.advanceTurn(state);
    } finally {
      randSpy.mockRestore();
    }
    expect(state.currentPlayerIndex).toBe(0);
    expect(state.turnNumber).toBe(2);
    expect(state.players[0].resources).toMatchObject({ gold: 12, crew: 2, supplies: 3 });
    expect(state.players[1].resources).toMatchObject({ gold: 2, crew: 2, supplies: 0 });

    // Storm expired and practice rerolled fresh weather.
    expect(state.globalWeather.duration).toBeGreaterThan(0);
  });

  test("dead tail player skipped: one wrap payout for the living, weather ticks once", () => {
    const base = makeState();
    const third = makePlayer("player_three");
    third.ships[0].health = 0;
    third.isActive = false;
    base.players.push(third);
    // Player 1's turn just ended; player 2 is dead. Skipping index 2 lands on
    // 0, which must still count as a completed round.
    base.currentPlayerIndex = 1;
    base.globalWeather = { type: "storm", duration: 3, effect: {} };

    const state = PirateGameManager.advanceTurn(base);

    expect(state.currentPlayerIndex).toBe(0);
    expect(state.turnNumber).toBe(2);
    expect(state.players[0].resources).toMatchObject({ gold: 12, crew: 2, supplies: 3 });
    expect(state.players[1].resources.gold).toBe(2);
    expect(state.players[2].resources.gold).toBe(0);
    expect(state.globalWeather.duration).toBe(2);
  });

  test("completed games are a no-op: no payout, no weather roll", () => {
    const done = { ...makeState(), gameStatus: "completed", turnNumber: 7 };
    const next = PirateGameManager.advanceTurn(done);
    expect(next).toBe(done);
    expect(next.turnNumber).toBe(7);
  });
});

describe("rulesVersion 2 settlement (non-scenario)", () => {
  function makePlayer(key: string): any {
    return {
      publicKey: key,
      resources: { gold: 0, crew: 0, cannons: 0, supplies: 0, wood: 0, rum: 0 },
      ships: [
        {
          id: `${key}_s`, type: "sloop", health: 100, maxHealth: 100,
          attack: 20, defense: 10, speed: 3, position: { x: 8, y: 8 },
          resources: { gold: 0, crew: 0, cannons: 0, supplies: 0, wood: 0, rum: 0 },
          ability: { name: "a", description: "", cooldown: 0, currentCooldown: 0, isReady: true, type: "offensive" },
          activeEffects: [],
        },
      ],
      controlledTerritories: ["0,0", "1,0", "2,0"],
      totalScore: 0,
      isActive: true,
      scanCharges: 3,
      scannedCoordinates: [],
      speedBonusAccumulated: 0,
      averageDecisionTimeMs: 0,
      totalMoves: 0,
      consecutiveAttacks: 0,
      lastActionWasAttack: false,
    };
  }

  function makeV2(): any {
    const map = makeMap();
    return {
      gameId: "v2x",
      gameMode: "Casual",
      rulesVersion: 2,
      players: [
        makePlayer(OWNER),
        { ...makePlayer(ENEMY), controlledTerritories: ["3,0"] },
      ],
      currentPlayerIndex: 0,
      gameMap: map,
      gameStatus: "active",
      turnNumber: 1,
      currentPhase: "movement",
      pendingActions: [],
      eventLog: [],
      globalWeather: { type: "storm", duration: 1, effect: {} },
      intercepts: {},
    };
  }

  const CALM_FOREVER = () => ({ type: "calm", duration: 9, effect: {} }) as any;
  const wrapTwice = (state: any) => {
    for (let i = 0; i < 4; i++) {
      state = PirateGameManager.advanceTurn(state, CALM_FOREVER);
    }
    return state;
  };

  test("v2 vs legacy over two wraps: wreck pays once, receipts land", () => {
    const v2 = wrapTwice(makeV2());
    const legacy = wrapTwice({ ...makeV2(), rulesVersion: undefined });

    // Legacy recurring treasure: 12 (storm) + 16 (calm) = 28 gold for OWNER.
    expect(legacy.players[0].resources.gold).toBe(28);
    expect(legacy.lastIncome).toBeUndefined();
    // v2: 12 first wrap, then only the calm port pays (wreck consumed).
    expect(v2.players[0].resources.gold).toBe(18);
    const [x, y] = "1,0".split(",").map(Number);
    expect(v2.gameMap.cells[x][y].type).toBe("water");
    expect(v2.gameMap.cells[x][y].owner).toBeNull();
    expect(v2.lastIncome[OWNER]).toMatchObject({ round: 2, gold: 6, salvage: 0 });
    expect(v2.lastIncome[ENEMY]).toBeDefined();
  });

  test.each([
    ["calm", 6],
    ["trade_winds", 8],
    ["storm", 2],
    ["fog", 4],
  ] as const)("port table under %s pays %dg via settleRoutes", (type, gold) => {
    const state = {
      ...makeV2(),
      globalWeather: { type, duration: 2, effect: {} },
    };
    const settled = settleRoutes(state);
    expect(settled.lastIncome?.[OWNER]).toMatchObject({
      portRate: gold,
      gold,
      salvage: 10,
      crew: 2,
      supplies: 3,
    });
  });

  test("dead cell owner is skipped before receipt or wreck consumption", () => {
    const state = makeV2();
    // Kill the owner: its treasure must not be consumed nor a receipt cut.
    state.players[0].ships[0].health = 0;
    state.players[0].isActive = false;
    const settled = settleRoutes(state);
    // Every captain still gets a row in the round log — just a zeroed one.
    expect(settled.lastIncome?.[OWNER]).toMatchObject({
      gold: 0,
      salvage: 0,
      crew: 0,
      supplies: 0,
    });
    const [x, y] = "1,0".split(",").map(Number);
    expect(settled.gameMap.cells[x][y]).toMatchObject({
      type: "treasure",
      owner: OWNER,
    });
    expect(settled.players[1].resources.gold).toBe(2); // living enemy still paid
  });

  test("a dead issuer's stale order denies nothing", () => {
    const state = makeV2();
    state.intercepts = { player_three: "0,0" }; // not a living captain
    const settled = settleRoutes(state);
    expect(settled.lastIncome?.[OWNER]?.denied ?? 0).toBe(0);
    expect(settled.lastIncome?.[OWNER]?.gold).toBe(2); // storm port
    expect(settled.lastIncome?.[OWNER]?.salvage).toBe(10); // wreck still lands
  });

  test("stale controlledTerritories can't shield a real enemy route", () => {
    const state = makeV2();
    // ENEMY's index no longer lists 3,0, but the cell is still theirs: the
    // intercept must still deny that port's gold.
    state.players[1].controlledTerritories = [];
    state.intercepts = { [OWNER]: "3,0" };
    const settled = settleRoutes(state);
    expect(settled.lastIncome?.[ENEMY]?.denied).toBe(2);
    expect(settled.lastIncome?.[ENEMY]?.gold).toBe(0);
    expect(settled.lastIncome?.[ENEMY]?.crew).toBe(2); // crew still lands
  });
});

describe("Voyage mode adapters", () => {
  const rawPlayer = (key: string) => ({
    pubkey: key,
    resources: { gold: 0, crew: 0, cannons: 0, supplies: 0 },
    ships: [],
    controlledTerritories: [],
    totalScore: 0,
    isActive: true,
    scanCharges: 3,
    scannedCoordinates: [],
    speedBonusAccumulated: 0,
    averageDecisionTimeMs: 0,
    totalMoves: 0,
  });

  const baseChain: any = {
    gameId: 9,
    authority: "auth",
    status: { active: {} },
    playerCount: 2,
    currentPlayerIndex: 0,
    turnNumber: 3,
    createdAt: 0,
    startedAt: 0,
    completedAt: null,
    winner: null,
    weatherType: { calm: {} },
    weatherDuration: 1,
    bump: 255,
    players: [rawPlayer("p1key"), rawPlayer("p2key")],
    territoryMap: Array.from({ length: 100 }, () => ({
      cellType: { water: {} },
      owner: null,
    })),
  };

  test("raw Voyage mode: rulesVersion 2, queued forecast, packed intercepts", () => {
    const chain = {
      ...baseChain,
      mode: {
        voyage: {
          // p2's slot: 1 + 2*10 + 0 = 21 → "2,0"; p1 has no order.
          intercepts: [0, 21, 0, 0],
          queued: { weatherType: { storm: {} }, duration: 2 },
        },
      },
    };
    const state = onChainToGameState(chain);
    expect(state.rulesVersion).toBe(2);
    expect(state.gameMode).toBe("Casual");
    expect(state.globalWeather?.type).toBe("calm"); // current round stays priced
    expect(state.queuedWeather).toEqual({ type: "storm", duration: 2, effect: {} });
    expect(state.intercepts).toEqual({ p2key: "2,0" });
  });

  test("raw Voyage with no queued forecast leaves queuedWeather undefined", () => {
    const chain = {
      ...baseChain,
      mode: { voyage: { intercepts: [0, 0, 0, 0], queued: null } },
    };
    const state = onChainToGameState(chain);
    expect(state.rulesVersion).toBe(2);
    expect(state.queuedWeather).toBeUndefined();
    expect(state.intercepts).toEqual({});
  });

  test("sanitized path decodes packed intercepts too; legacy stays flat", () => {
    const sanitized = mapOnChainToLocal(
      {
        ...baseChain,
        mode: {
          voyage: {
            // p1's slot: 1 + 3*10 + 3 = 34 → "3,3"
            intercepts: [34, 0, 0, 0],
            queued: null,
          },
        },
        players: [
          { ...rawPlayer("p1key"), publicKey: "p1key" },
          { ...rawPlayer("p2key"), publicKey: "p2key" },
        ],
      },
      "9",
    );
    expect(sanitized.rulesVersion).toBe(2);
    expect(sanitized.intercepts).toEqual({ p1key: "3,3" });

    const legacy = onChainToGameState({ ...baseChain, mode: { casual: {} } });
    expect(legacy.rulesVersion).toBeUndefined();
    expect(legacy.queuedWeather).toBeUndefined();
    expect(legacy.intercepts).toBeUndefined();
  });

  test("voyage helpers ignore out-of-range packed values", () => {
    const mode = { voyage: { intercepts: [0, 101, 255, 7], queued: null } };
    // 7 → 1+0*10+6? no: v=7 → x=0,y=6 → "0,6"; 101 and 255 ignored.
    expect(voyageIntercepts(mode, ["a", "b", "c", "d"])).toEqual({ d: "0,6" });
    expect(voyageQueuedWeather(mode)).toBeUndefined();
  });
});
