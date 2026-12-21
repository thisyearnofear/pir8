/**
 * Captain's Gambit route markers — the chart-side derivation of the selected
 * ship's valid sealed-order targets. One source for the route flags, the
 * tap-to-preview channel and the dotted preview line, mirroring how
 * blackwaterRoutes feeds the Blackwater table.
 *
 * Markers only exist for the currently selected ship; empty otherwise.
 * Never references Reef's sealed plan — only Tide's own order vocabulary.
 */

import type { GameState } from "@/types/game";
import { GAMBIT_TIDE, gambitOrderOptions } from "@/lib/captainsGambit";
import type { RouteMarker } from "../PirateMap";

const KIND_LABEL: Record<string, string> = {
  capture: "Capture",
  salvage: "Salvage",
  intercept: "Intercept",
  sail: "Sail",
};

export function gambitRouteMarkers(
  state: GameState,
  shipId: string | null,
): RouteMarker[] {
  if (!shipId) return [];
  if (state.scenario?.id !== "gambit") return [];
  if (state.gameStatus !== "active") return [];

  const entry = gambitOrderOptions(state, GAMBIT_TIDE).find(
    (o) => o.shipId === shipId,
  );
  if (!entry) return [];

  const byCoord = new Map<string, { marker: RouteMarker; kind: string }>();
  for (const opt of entry.orders) {
    if (!opt.valid || !opt.coordinate) continue;
    const gold = opt.gold ?? 0;
    const marker: RouteMarker = {
      coordinate: opt.coordinate,
      name: KIND_LABEL[opt.kind] ?? opt.kind,
      gold,
      blocked: opt.blockedGold ?? gold,
    };
    const existing = byCoord.get(opt.coordinate);
    // A targeted order (capture/salvage/intercept) outranks a plain sail
    // marker when both land on the same cell.
    if (!existing || (existing.kind === "sail" && opt.kind !== "sail")) {
      byCoord.set(opt.coordinate, { marker, kind: opt.kind });
    }
  }
  return Array.from(byCoord.values(), (v) => v.marker);
}
