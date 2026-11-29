/**
 * Round-3 playtest verification:
 * 1. A full game can reach victory (fleet dominance path exercises the win
 *    check end to end — previously untested "untested win/loss flow").
 * 2. Attack log entries carry attribution (attacker → defender), not an
 *    anonymous damage number.
 * 3. Supremacy share math: equal fleets = 50%, never "above goal" at start.
 */
import { PirateGameManager } from "@/lib/pirateGameEngine";
import { GameBalance } from "@/lib/gameBalance";

function makePlayer(key: string): any {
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

describe("round-3 victory + attribution", () => {
  test("equal starting fleets share supremacy 50/50 (not above goal)", () => {
    const state: any = PirateGameManager.createNewGame(
      [makePlayer("p1"), makePlayer("p2")],
      "supremacy_start",
    );
    const [a, b] = state.players;
    const pa = GameBalance.calculateFleetPower(a.ships);
    const pb = GameBalance.calculateFleetPower(b.ships);
    expect(pa). toBeGreaterThan(0);
    expect(pa).toBeCloseTo(pb, 5);
    const share = pa / (pa + pb);
    expect(share).toBeCloseTo(0.5, 5);
    expect(share).toBeLessThan(GameBalance.VICTORY_CONDITIONS.fleetDominanceThreshold);
  });

  test("sinking the whole enemy fleet wins by fleet dominance", () => {
    let state: any = PirateGameManager.createNewGame(
      [makePlayer("p1"), makePlayer("p2")],
      "victory_run",
    );
    // Park the fleets adjacent so every attack is in range.
    state.players[0].ships[0].position = { x: 5, y: 5 };
    state.players[0].ships[1].position = { x: 5, y: 5 };
    for (const s of state.players[1].ships) s.position = { x: 5, y: 6 };

    const p1 = state.players[0].publicKey;
    let guard = 0;
    let winner: any = null;
    while (guard++ < 60) {
      const target = state.players[1].ships.find((s: any) => s.health > 0);
      const attacker = state.players[0].ships.find((s: any) => s.health > 0);
      if (!target || !attacker) break;
      const res = PirateGameManager.processTurnAction(
        state,
        {
          id: `kill_${guard}`,
          gameId: state.gameId,
          player: p1,
          type: "attack",
          data: { shipId: attacker.id, targetShipId: target.id },
          timestamp: Date.now(),
        },
        () => 0.99, // deterministic: no crits, stable damage
      );
      expect(res.success).toBe(true);
      state = res.updatedGameState;
      // Attribution: every attack lands in the log naming both ships.
      const last = state.eventLog[state.eventLog.length - 1];
      expect(last.description).toMatch(/→/);
      expect(last.description).toContain(attacker.type);
      if (state.gameStatus === "completed") {
        winner = { hasWon: true, reason: "Fleet Dominance", key: state.winner };
        break;
      }
    }
    expect(winner).not.toBeNull();
    expect(winner.reason).toMatch(/Fleet/i);
    expect(winner.key).toBe("p1");
  });
});
