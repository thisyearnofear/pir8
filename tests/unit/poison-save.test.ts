import { usePirateGameStore } from "@/store/gameStore";
import { PirateGameManager } from "@/lib/pirateGameEngine";

function makeHuman(key: string): any {
  return {
    publicKey: key,
    username: "Guest",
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

// Node env has no window: install a minimal one so the slice's storage
// paths execute exactly as they do in the browser. The slice touches both
// `window.localStorage` and bare `localStorage`, so both must exist.
const mem: Record<string, string> = {};
const mockStorage = {
  getItem: (k: string) => (k in mem ? mem[k]! : null),
  setItem: (k: string, v: string) => {
    mem[k] = String(v);
  },
  removeItem: (k: string) => {
    delete mem[k];
  },
  clear: () => {
    for (const k of Object.keys(mem)) delete mem[k];
  },
};
(global as any).window = { localStorage: mockStorage };
(global as any).localStorage = mockStorage;

describe("poisoned practice saves", () => {
  beforeEach(() => {
    for (const k of Object.keys(mem)) delete mem[k];
    usePirateGameStore.setState({ gameState: null, gameMode: "on-chain" } as any);
  });

  it("discards an empty-cells save and announces a fresh chart", () => {
    const game: any = PirateGameManager.createPracticeGame(makeHuman("guest_x"), "pirate");
    game.gameStatus = "active";
    game.gameMap.cells = [];
    window.localStorage.setItem("pir8_practice_game_v2", JSON.stringify(game));

    const ok = usePirateGameStore.getState().startPracticeGame(makeHuman("guest_x"), "pirate");
    const state = usePirateGameStore.getState();
    expect(ok).toBe(true);
    expect(state.gameState?.gameMap?.cells?.length).toBeGreaterThan(0);
    expect(state.gameState?.turnNumber).toBe(1);
    expect(state.showMessage || "").toMatch(/Old chart was unreadable/);
  });

  it("resumes a healthy save without the notice", () => {
    const game: any = PirateGameManager.createPracticeGame(makeHuman("guest_y"), "pirate");
    game.gameStatus = "active";
    window.localStorage.setItem("pir8_practice_game_v2", JSON.stringify(game));

    const ok = usePirateGameStore.getState().startPracticeGame(makeHuman("guest_y"), "pirate");
    const state = usePirateGameStore.getState();
    expect(ok).toBe(true);
    expect(state.showMessage || "").toMatch(/Resumed your practice battle/);
  });


  it("discards a completed save without calling it corrupt", () => {
    const game: any = PirateGameManager.createPracticeGame(makeHuman("guest_done"), "pirate");
    game.gameStatus = "completed";
    game.winner = "guest_done";
    window.localStorage.setItem("pir8_practice_game_v2", JSON.stringify(game));

    const ok = usePirateGameStore.getState().startPracticeGame(makeHuman("guest_done"), "pirate");
    const state = usePirateGameStore.getState();
    expect(ok).toBe(true);
    expect(state.gameState?.gameStatus).toBe("active");
    expect(state.showMessage || "").not.toMatch(/Old chart was unreadable/);
    expect(state.showMessage || "").toMatch(/Practice mode started/);
  });

  it("rejects moves onto occupied cells with a reason", () => {
    const game: any = PirateGameManager.createPracticeGame(makeHuman("guest_z"), "pirate");
    game.gameStatus = "active";
    const human = game.players.find((p: any) => !p.publicKey.startsWith("AI_"));
    const ai = game.players.find((p: any) => p.publicKey.startsWith("AI_"));
    // Stack the AI lurker onto the human lead ship's cell.
    ai.ships[0].position = { ...human.ships[0].position };
    game.gameMap.cells[human.ships[0].position.x][human.ships[0].position.y].type = "water";
    const action: any = {
      id: "occ",
      gameId: game.gameId,
      player: human.publicKey,
      type: "move_ship",
      data: { shipId: human.ships[1].id, toCoordinate: `${human.ships[0].position.x},${human.ships[0].position.y}` },
      timestamp: 1,
    };
    const result = PirateGameManager.processTurnAction(game, action);
    expect(result.success).toBe(false);
    expect(result.message).toMatch(/occupied/i);
  });
});
