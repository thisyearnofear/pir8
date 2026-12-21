/**
 * matchCues — the pure frame-diff behind useMatchSound (plans/sound-design.md).
 *
 * Rules under test:
 * - silent without a baseline, on match/seat change, on turn rollback, and
 *   when the previous frame wasn't active
 * - exactly one terminal cue (victory / defeat / draw) on the completion edge
 * - sail on own new move event; broadside only when BOTH ships were visible
 *   in the previous frame (sunk targets included); hidden action stays silent
 * - storm only on the inactive->active edge (queued weather never reaches it)
 * - own new receipt: denied -> 'denied', landed salvage -> 'salvage',
 *   passive port gold alone is silent
 */
import { matchCues, type SoundFrame } from "@/lib/audio/matchCues";
import type { GameEvent, RoundIncome } from "@/types/game";

const CAPTAIN = "captain_reef";
const GAME = "game_1";

function frame(partial: Partial<SoundFrame> = {}): SoundFrame {
  return {
    gameId: GAME,
    captain: CAPTAIN,
    status: "active",
    turn: 1,
    storm: false,
    visible: new Set<string>(),
    ...partial,
  };
}

function event(partial: Partial<GameEvent> = {}): GameEvent {
  return {
    id: "ev1",
    type: "ship_moved",
    playerId: CAPTAIN,
    turnNumber: 1,
    timestamp: 1,
    description: "",
    data: {},
    ...partial,
  };
}

function receipt(partial: Partial<RoundIncome> = {}): RoundIncome {
  return { round: 1, portRate: 5, gold: 0, crew: 0, supplies: 0, salvage: 0, denied: 0, ...partial };
}

describe("matchCues", () => {
  it("is silent on the first frame (initial mount / direct deep link)", () => {
    expect(matchCues(undefined, frame())).toEqual([]);
  });

  it("is silent on a duplicate snapshot", () => {
    const f = frame({ event: event(), receipt: receipt() });
    expect(matchCues(f, { ...f })).toEqual([]);
  });

  it("is silent when the match id or seat changes (rematch / new seat)", () => {
    const prev = frame({ event: event(), receipt: receipt() });
    expect(
      matchCues(prev, frame({ gameId: "game_2", event: event({ id: "ev2" }) })),
    ).toEqual([]);
    expect(
      matchCues(prev, frame({ captain: "other", event: event({ id: "ev2" }) })),
    ).toEqual([]);
  });

  it("is silent when the turn rolls back (same-id rematch)", () => {
    const prev = frame({ turn: 4, event: event(), receipt: receipt({ round: 3 }) });
    const next = frame({ turn: 1, event: event({ id: "ev2" }) });
    expect(matchCues(prev, next)).toEqual([]);
  });

  it("is silent when the previous frame was not active", () => {
    const prev = frame({ status: "waiting" });
    const next = frame({ event: event() });
    expect(matchCues(prev, next)).toEqual([]);
  });

  it("plays sail once for a new own move event", () => {
    const prev = frame();
    const next = frame({ event: event({ id: "m1" }) });
    expect(matchCues(prev, next)).toEqual(["sail"]);
    // Same event id again -> silent.
    expect(matchCues(next, { ...next })).toEqual([]);
  });

  it("ignores events belonging to another captain (hidden enemy action)", () => {
    const prev = frame();
    const next = frame({
      event: event({ id: "e9", playerId: "captain_tide", type: "ship_moved" }),
    });
    expect(matchCues(prev, next)).toEqual([]);
  });

  it("plays broadside when attacker and target were both visible before the shot", () => {
    const prev = frame({ visible: new Set(["s1", "s2"]) });
    const next = frame({
      visible: new Set(["s1"]), // s2 sank this shot
      event: event({
        id: "a1",
        type: "ship_attacked",
        data: { shipId: "s1", targetShipId: "s2", targetDestroyed: true },
      }),
    });
    expect(matchCues(prev, next)).toEqual(["broadside"]);
    expect(matchCues(next, { ...next })).toEqual([]);
  });

  it("stays silent when the attack target was hidden before the shot", () => {
    const prev = frame({ visible: new Set(["s1"]) });
    const next = frame({
      visible: new Set(["s1", "s2"]),
      event: event({
        id: "a2",
        type: "ship_attacked",
        data: { shipId: "s1", targetShipId: "s2" },
      }),
    });
    expect(matchCues(prev, next)).toEqual([]);
  });

  it("emits storm only on the inactive->active edge", () => {
    const calm = frame({ storm: false });
    const storm = frame({ storm: true });
    expect(matchCues(calm, storm)).toEqual(["storm"]);
    expect(matchCues(storm, { ...storm })).toEqual([]);
    expect(matchCues(storm, frame({ storm: true, turn: 2 }))).toEqual([]);
  });

  it("emits denied for an intercepted round, salvage for landed salvage, nothing for passive port gold", () => {
    const prev = frame();
    expect(matchCues(prev, frame({ receipt: receipt({ round: 2, denied: 4 }) }))).toEqual([
      "denied",
    ]);
    expect(matchCues(prev, frame({ receipt: receipt({ round: 2, salvage: 10 }) }))).toEqual([
      "salvage",
    ]);
    expect(
      matchCues(prev, frame({ receipt: receipt({ round: 2, gold: 8, crew: 2 }) })),
    ).toEqual([]);
    // Same round receipt again -> silent.
    const settled = frame({ receipt: receipt({ round: 2, salvage: 10 }) });
    expect(matchCues(settled, { ...settled })).toEqual([]);
  });

  it("rings a small bell only when a Blackwater receipt shows a newly secured port", () => {
    const prev = frame({ blackwater: true, receipt: receipt({ round: 2, crew: 2 }) });
    // Crew yield rose: the sloop claimed a port this settle.
    expect(
      matchCues(prev, frame({ blackwater: true, receipt: receipt({ round: 3, crew: 4, gold: 4 }) })),
    ).toEqual(["port"]);
    // A denied haul still outranks the bell.
    expect(
      matchCues(
        prev,
        frame({ blackwater: true, receipt: receipt({ round: 3, crew: 4, gold: 4, denied: 2 }) }),
      ),
    ).toEqual(["denied"]);
    // Same crew yield: passive income stays silent.
    expect(
      matchCues(prev, frame({ blackwater: true, receipt: receipt({ round: 3, crew: 2, gold: 4 }) })),
    ).toEqual([]);
    // Outside Blackwater, crew yield alone never rings.
    const open = frame({ receipt: receipt({ round: 2, crew: 2 }) });
    expect(
      matchCues(open, frame({ receipt: receipt({ round: 3, crew: 4, gold: 4 }) })),
    ).toEqual([]);
  });

  it("denied outranks salvage when a round both paid and was interdicted", () => {
    const prev = frame();
    const next = frame({ receipt: receipt({ round: 2, denied: 3, salvage: 10 }) });
    expect(matchCues(prev, next)).toEqual(["denied"]);
  });

  it("returns exactly one terminal cue: victory, defeat or draw", () => {
    const prev = frame();
    expect(
      matchCues(prev, frame({ status: "completed", winner: CAPTAIN })),
    ).toEqual(["victory"]);
    expect(
      matchCues(prev, frame({ status: "completed", winner: "captain_tide" })),
    ).toEqual(["defeat"]);
    expect(matchCues(prev, frame({ status: "completed" }))).toEqual(["draw"]);
    // Completed frame again -> silent (no repeated stinger).
    const done = frame({ status: "completed", winner: CAPTAIN });
    expect(matchCues(done, { ...done })).toEqual([]);
  });

  it("does not narrate a completion it never saw live (deep link into results)", () => {
    const prev = frame({ status: "completed", winner: CAPTAIN });
    const next = frame({ status: "completed", winner: CAPTAIN });
    expect(matchCues(prev, next)).toEqual([]);
  });
});
