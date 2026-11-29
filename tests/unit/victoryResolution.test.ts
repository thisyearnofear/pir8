import { PirateGameManager } from "@/lib/pirateGameEngine";
import { VictoryEngine } from "@/lib/engine/victory";
import { GameBalance } from "@/lib/gameBalance";
import type { GameMap, GameState, Player } from "@/types/game";

function makePlayer(key: string): Player {
  return {
    publicKey: key,
    username: key,
    resources: { gold: 1000, crew: 50, cannons: 10, supplies: 100, wood: 0, rum: 0 },
    ships: [],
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

function activePracticeState(): GameState {
  const state = PirateGameManager.createNewGame(
    [makePlayer("p1"), makePlayer("p2")],
    `victory_test_${Date.now()}`,
  );
  return { ...state, gameStatus: "active" };
}

function makePortMap(): GameMap {
  return {
    size: 2,
    cells: [
      [
        { coordinate: "0,0", type: "port", owner: "p1", resources: {}, isContested: false },
        { coordinate: "0,1", type: "port", owner: null, resources: {}, isContested: false },
      ],
      [
        { coordinate: "1,0", type: "port", owner: null, resources: {}, isContested: false },
        { coordinate: "1,1", type: "port", owner: null, resources: {}, isContested: false },
      ],
    ],
  };
}

describe("authoritative victory resolution", () => {
  test("a combat action that sinks the final enemy ship completes the game immediately", () => {
    const state = activePracticeState();
    const attacker = state.players[0]!.ships[0]!;
    const target = state.players[1]!.ships[0]!;

    attacker.position = { x: 4, y: 4 };
    target.position = { x: 4, y: 5 };
    target.health = 1;
    for (const ship of state.players[1]!.ships) {
      if (ship.id !== target.id) ship.health = 0;
    }

    const result = PirateGameManager.processTurnAction(
      state,
      {
        id: "finishing_blow",
        gameId: state.gameId,
        player: "p1",
        type: "attack",
        data: { shipId: attacker.id, targetShipId: target.id },
        timestamp: Date.now(),
      },
      () => 0.99,
    );

    expect(result.success).toBe(true);
    expect(result.updatedGameState.gameStatus).toBe("completed");
    expect(result.updatedGameState.winner).toBe("p1");
  });

  test("advanceTurn resolves the max-round game end when the round counter rolls over", () => {
    const state = activePracticeState();
    state.turnNumber = 34;
    state.currentPlayerIndex = 1;

    const advanced = PirateGameManager.advanceTurn(state);

    expect(advanced.turnNumber).toBe(35);
    expect(advanced.gameStatus).toBe("completed");
    expect(advanced.winner).toBeTruthy();
  });

  test("territory dominance is measured against all valuable map territory, not only claimed territory", () => {
    const player = makePlayer("p1");
    player.controlledTerritories = ["0,0"];
    const other = makePlayer("p2");

    const result = GameBalance.checkVictoryConditions(player, [player, other], makePortMap());

    expect(result.hasWon).toBe(false);
  });

  test("VictoryEngine honors the economic dominance rule advertised by the HUD", () => {
    const state = activePracticeState();
    state.players[0]!.resources = {
      gold: 10000,
      crew: 0,
      cannons: 0,
      supplies: 0,
      wood: 0,
      rum: 0,
    };

    const result = VictoryEngine.checkGameEnd(state);

    expect(result.isGameOver).toBe(true);
    expect(result.winner?.publicKey).toBe("p1");
    expect(result.updatedGameState.gameStatus).toBe("completed");
  });
});
