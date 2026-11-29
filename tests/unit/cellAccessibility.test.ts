import { buildCellAriaLabel } from "@/lib/cellAccessibility";
import type { TerritoryCell } from "@/types/game";

const port: TerritoryCell = {
  coordinate: "6,1",
  type: "port",
  owner: "enemy",
  resources: {},
  isContested: false,
};

describe("buildCellAriaLabel fog-of-war privacy", () => {
  test("hidden cells do not reveal terrain or ownership", () => {
    const label = buildCellAriaLabel({
      coordinate: "6,1",
      cell: port,
      intelState: "hidden",
      currentPlayerPK: "me",
    });

    expect(label).toBe("Cell 6,1, hidden");
    expect(label).not.toContain("port");
    expect(label).not.toContain("enemy");
  });

  test("hidden cells can expose input state without exposing terrain", () => {
    const label = buildCellAriaLabel({
      coordinate: "6,1",
      cell: port,
      intelState: "hidden",
      currentPlayerPK: "me",
      isMoveOption: true,
    });

    expect(label).toBe("Cell 6,1, hidden, move available");
  });

  test("currently scanned cells include terrain and ownership", () => {
    const label = buildCellAriaLabel({
      coordinate: "6,1",
      cell: { ...port, owner: "me" },
      intelState: "current",
      currentPlayerPK: "me",
    });

    expect(label).toBe("Cell 6,1, port, controlled by you, scanned");
  });

  test("stale cells do not leak current ownership changes", () => {
    const label = buildCellAriaLabel({
      coordinate: "6,1",
      cell: port,
      intelState: "stale",
      currentPlayerPK: "me",
    });

    expect(label).toBe("Cell 6,1, port, stale intel");
    expect(label).not.toContain("enemy controlled");
  });
});
