import type { GambitOrder, GambitOrderKind } from "./captainsGambit";

/**
 * Shared encoding for sealing one side's paired gambit orders into the
 * 32-byte blob stored in a pir8-match-session SealedOrders PDA. The program
 * treats the blob as opaque; this codec is the contract between the browser
 * client, the reef-signer API routes, and scripts/match-session.
 *
 * Layout (one side per blob; each side has at most one sloop + one frigate):
 *   byte 0: round (1-5)
 *   bytes 1-4: sloop   action, x, y, targetShip
 *   bytes 5-8: frigate action, x, y, targetShip
 *   bytes 9-31: zero
 *
 * action: 0 hold · 1 capture · 2 salvage · 3 sail · 4 intercept · 5 broadside
 * x/y:    target coordinate 0-9, or 255 when the order has no coordinate
 * targetShip: 0 enemy sloop · 1 enemy frigate · 255 none
 */

const ACTION_TO_CODE: Record<GambitOrderKind, number> = {
  hold: 0,
  capture: 1,
  salvage: 2,
  sail: 3,
  intercept: 4,
  broadside: 5,
};

const CODE_TO_ACTION: Record<number, GambitOrderKind> = {
  0: "hold",
  1: "capture",
  2: "salvage",
  3: "sail",
  4: "intercept",
  5: "broadside",
};

const NONE = 255;

function coordToXY(coordinate: string | undefined): [number, number] {
  if (!coordinate) return [NONE, NONE];
  const [x = NaN, y = NaN] = coordinate.split(",").map((n) => parseInt(n, 10));
  if (Number.isNaN(x) || Number.isNaN(y)) return [NONE, NONE];
  return [x, y];
}

/**
 * Encode one side's orders. `ships` maps ship type → ship id for the sealing
 * side; orders reference those ids. A missing/dead ship encodes as hold.
 */
export function encodeOrderBlob(
  round: number,
  orders: GambitOrder[],
  ships: { sloop?: string; frigate?: string },
  enemyShips: { sloop?: string; frigate?: string },
): number[] {
  const blob = new Array(32).fill(0);
  blob[0] = round;

  const writeShip = (type: "sloop" | "frigate", offset: number) => {
    const shipId = ships[type];
    const order = shipId ? orders.find((o) => o.shipId === shipId) : undefined;
    if (!order) {
      blob[offset] = 0;
      blob[offset + 1] = NONE;
      blob[offset + 2] = NONE;
      blob[offset + 3] = NONE;
      return;
    }
    blob[offset] = ACTION_TO_CODE[order.kind] ?? 0;
    const [x, y] = coordToXY(order.coordinate);
    blob[offset + 1] = x;
    blob[offset + 2] = y;
    let target = NONE;
    if (order.targetShipId) {
      if (enemyShips.sloop && order.targetShipId === enemyShips.sloop) target = 0;
      else if (enemyShips.frigate && order.targetShipId === enemyShips.frigate) target = 1;
    }
    blob[offset + 3] = target;
  };

  writeShip("sloop", 1);
  writeShip("frigate", 5);
  return blob;
}

/**
 * Decode a blob back into full GambitOrder objects, rehydrating ship ids from
 * the live game state. Ships with no living counterpart or a hold action are
 * omitted — matching the resolution input shape (dead ships need no order,
 * and hold orders are valid explicit input).
 */
export function decodeOrderBlob(
  blob: number[] | Uint8Array,
  ships: { sloop?: string; frigate?: string },
  enemyShips: { sloop?: string; frigate?: string },
): { round: number; orders: GambitOrder[] } {
  const b = Array.from(blob);
  const round = b[0] ?? 0;
  const orders: GambitOrder[] = [];

  const readShip = (type: "sloop" | "frigate", offset: number) => {
    const shipId = ships[type];
    if (!shipId) return;
    const kind = CODE_TO_ACTION[b[offset] ?? 0];
    if (!kind) return;
    const x = b[offset + 1] ?? NONE;
    const y = b[offset + 2] ?? NONE;
    const targetCode = b[offset + 3] ?? NONE;
    const order: GambitOrder = { shipId, kind };
    if (x !== NONE && y !== NONE) order.coordinate = `${x},${y}`;
    if (targetCode === 0 && enemyShips.sloop) order.targetShipId = enemyShips.sloop;
    if (targetCode === 1 && enemyShips.frigate) order.targetShipId = enemyShips.frigate;
    orders.push(order);
  };

  readShip("sloop", 1);
  readShip("frigate", 5);
  return { round, orders };
}
