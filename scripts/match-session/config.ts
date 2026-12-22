import { PublicKey } from "@solana/web3.js";

export const BASE_ENDPOINT = "https://rpc.magicblock.app/devnet";
export const TEE_ENDPOINT = "https://devnet-tee.magicblock.app";
export const TEE_WS_ENDPOINT = "wss://devnet-tee.magicblock.app";
export const ER_VALIDATOR = new PublicKey("MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo");
export const PROGRAM_ID = new PublicKey("DWF1KGBoW2ZzuZiKFu9oT9H3KMMygowRp3FkXym5mEwU");

export const SESSION_SEED = "session";
export const ORDERS_SEED = "orders";
export const MAX_ROUNDS = 5;

/** Client-side encoding of one round's paired orders into the 32-byte blob.
 * Byte layout (client-defined; the program treats the blob as opaque):
 *   0: round number (1-5)
 *   1: ship1 action   2: ship1 target island   3: ship1 target ship
 *   4: ship2 action   5: ship2 target island   6: ship2 target ship
 *   7..31: zero padding
 * Actions: 0 hold, 1 capture, 2 salvage, 3 broadside, 4 intercept, 5 move
 */
export function encodeOrders(
  round: number,
  ship1: { action: number; targetIsland: number; targetShip: number },
  ship2: { action: number; targetIsland: number; targetShip: number },
): number[] {
  const blob = new Array(32).fill(0);
  blob[0] = round;
  blob[1] = ship1.action; blob[2] = ship1.targetIsland; blob[3] = ship1.targetShip;
  blob[4] = ship2.action; blob[5] = ship2.targetIsland; blob[6] = ship2.targetShip;
  return blob;
}

export function decodeOrders(blob: number[] | Uint8Array) {
  const b = Array.from(blob);
  return {
    round: b[0],
    ship1: { action: b[1], targetIsland: b[2], targetShip: b[3] },
    ship2: { action: b[4], targetIsland: b[5], targetShip: b[6] },
  };
}
