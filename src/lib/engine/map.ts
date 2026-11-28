import {
  GameMap,
  Coordinate,
  TerritoryCell,
  TERRITORY_RESOURCE_GENERATION,
} from "../../types/game";

export class MapEngine {
  static createGameMap(size: number = 10): GameMap {
    // Initialize empty water map
    const cells: TerritoryCell[][] = Array(size)
      .fill(null)
      .map(() => []);

    for (let x = 0; x < size; x++) {
      for (let y = 0; y < size; y++) {
        cells[x]![y] = {
          coordinate: `${x},${y}`,
          type: "water",
          owner: null,
          resources: {},
          isContested: false,
        };
      }
    }

    const numIslands = Math.floor(size / 3) + 1;
    const islandCenters: Coordinate[] = [];

    const findValidSeed = (minDist: number): Coordinate | null => {
      let attempts = 0;
      while (attempts < 20) {
        const x = Math.floor(Math.random() * (size - 4)) + 2;
        const y = Math.floor(Math.random() * (size - 4)) + 2;
        let valid = true;
        for (const center of islandCenters) {
          if (
            Math.max(Math.abs(x - center.x), Math.abs(y - center.y)) <
            minDist
          ) {
            valid = false;
            break;
          }
        }
        if (valid) return { x, y };
        attempts++;
      }
      return null;
    };

    for (let i = 0; i < numIslands; i++) {
      const seed = findValidSeed(3);
      if (seed) islandCenters.push(seed);
    }

    for (const center of islandCenters) {
      cells[center.x]![center.y]!.type = "island";
      const neighbors = [
        { x: center.x + 1, y: center.y },
        { x: center.x - 1, y: center.y },
        { x: center.x, y: center.y + 1 },
        { x: center.x, y: center.y - 1 },
        { x: center.x + 1, y: center.y + 1 },
        { x: center.x - 1, y: center.y - 1 },
        { x: center.x + 1, y: center.y - 1 },
        { x: center.x - 1, y: center.y + 1 },
      ];
      for (const n of neighbors) {
        if (n.x >= 0 && n.x < size && n.y >= 0 && n.y < size) {
          const rand = Math.random();
          if (rand < 0.4) cells[n.x]![n.y]!.type = "island";
          else if (rand < 0.7) cells[n.x]![n.y]!.type = "port";
        }
      }
    }

    let treasuresPlaced = 0;
    let attempts = 0;
    while (treasuresPlaced < 3 && attempts < 50) {
      const x = Math.floor(Math.random() * size);
      const y = Math.floor(Math.random() * size);
      if (cells[x]![y]!.type === "water") {
        let minDistanceToLand = 999;
        for (const center of islandCenters) {
          const d = Math.max(
            Math.abs(x - center.x),
            Math.abs(y - center.y),
          );
          if (d < minDistanceToLand) minDistanceToLand = d;
        }
        if (minDistanceToLand > 2.5) {
          cells[x]![y]!.type = "treasure";
          treasuresPlaced++;
        }
      }
      attempts++;
    }

    const hazardCount = Math.floor(size * size * 0.15);
    for (let i = 0; i < hazardCount; i++) {
      const x = Math.floor(Math.random() * size);
      const y = Math.floor(Math.random() * size);
      if (cells[x]![y]!.type === "water") {
        const rand = Math.random();
        if (rand < 0.4) cells[x]![y]!.type = "storm";
        else if (rand < 0.7) cells[x]![y]!.type = "reef";
        else cells[x]![y]!.type = "whirlpool";
      }
    }

    for (let x = 0; x < size; x++) {
      for (let y = 0; y < size; y++) {
        const cell = cells[x]![y]!;
        cell.resources = { ...(TERRITORY_RESOURCE_GENERATION[cell.type] || {}) };
      }
    }

    return { cells, size };
  }

  /**
   * Simple BFS pathfinding to check if a move is valid.
   * Can be extended to A* for more complex requirements.
   */
  static isPathClear(
    map: GameMap, 
    start: Coordinate, 
    end: Coordinate, 
    blockedTypes: string[] = ["island", "reef", "whirlpool"]
  ): boolean {
    // Simplified: check if target is traversable
    const targetCell = map.cells[end.x]?.[end.y];
    if (!targetCell || blockedTypes.includes(targetCell.type)) {
      return false;
    }
    return true;
  }
}
