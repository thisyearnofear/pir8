import type { Ship, TerritoryCell } from "@/types/game";
import type { IntelState } from "@/lib/visibility";

export interface CellAriaLabelInput {
  coordinate: string;
  ship?: Ship | null;
  isOwnShip?: boolean;
  cell?: TerritoryCell | null;
  intelState: IntelState;
  currentPlayerPK?: string;
  isMoveOption?: boolean;
  isAttackOption?: boolean;
  damagePreview?: string | number | null;
  isThreatened?: boolean;
}

export function buildCellAriaLabel({
  coordinate,
  ship,
  isOwnShip = false,
  cell,
  intelState,
  currentPlayerPK,
  isMoveOption = false,
  isAttackOption = false,
  damagePreview = null,
  isThreatened = false,
}: CellAriaLabelInput): string {
  const parts: string[] = [`Cell ${coordinate}`];

  if (ship) {
    const owner = isOwnShip ? "your" : "enemy";
    parts.push(`${owner} ${ship.type}, ${ship.health} of ${ship.maxHealth} HP`);
  }

  if (intelState === "hidden") {
    parts.push("hidden");
  } else {
    if (cell?.type && cell.type !== "water") parts.push(cell.type);
    if (intelState === "current" && cell?.owner) {
      parts.push(cell.owner === currentPlayerPK ? "controlled by you" : "enemy controlled");
    }
    parts.push(intelState === "stale" ? "stale intel" : "scanned");
  }

  if (isMoveOption) parts.push("move available");
  if (isAttackOption) parts.push(`attack available${damagePreview ? `, estimated damage ${damagePreview}` : ""}`);
  if (isThreatened && !isMoveOption && !isAttackOption) parts.push("threatened");

  return parts.join(", ");
}
