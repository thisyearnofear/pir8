import { GameBalance } from "@/lib/gameBalance";

describe("combat damage explanations", () => {
  test("damage range matches the real full-health sloop-vs-sloop combat math", () => {
    const range = GameBalance.calculateCombatDamageRange({
      attackerType: "sloop",
      defenderType: "sloop",
      attackerHealth: 100,
      defenderDefense: 10,
      turnNumber: 1,
      distance: 1,
    });

    expect(range.min).toBe(39);
    expect(range.max).toBe(54);
    expect(range.criticalMax).toBeGreaterThan(range.max);
  });

  test("range includes momentum and distance modifiers", () => {
    const close = GameBalance.calculateCombatDamageRange({
      attackerType: "sloop",
      defenderType: "sloop",
      attackerHealth: 100,
      defenderDefense: 10,
      turnNumber: 1,
      distance: 1,
      isMomentumHit: true,
    });
    const far = GameBalance.calculateCombatDamageRange({
      attackerType: "sloop",
      defenderType: "sloop",
      attackerHealth: 100,
      defenderDefense: 10,
      turnNumber: 1,
      distance: 2,
    });

    expect(close.max).toBeGreaterThan(54);
    expect(far.max).toBeLessThan(54);
  });
});
