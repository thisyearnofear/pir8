import { BN } from "@coral-xyz/anchor";
import { Connection, Keypair, PublicKey, SystemProgram, Transaction, sendAndConfirmTransaction } from "@solana/web3.js";
import * as nacl from "tweetnacl";
import { getAuthToken } from "@magicblock-labs/ephemeral-rollups-sdk";
import { reefPlan, GAMBIT_REEF, GAMBIT_TIDE } from "../captainsGambit";
import { encodeOrderBlob } from "../orderBlobCodec";
import type { GameState } from "../../types/game";

/**
 * Server-side reef signer for ER-integrated practice matches. Holds the reef
 * keypair: reef orders are computed and sealed independently of the player's
 * browser, so the client can neither read them before the reveal (the TEE
 * permission denies non-member reads) nor seal sabotage orders on reef's
 * behalf. Resolution still executes client-side — the service's role in the
 * protocol is independent commitment, nothing more. It never custodies player
 * value: practice sessions carry no stake, and the house key only ever funds
 * small devnet lamport amounts so fresh player keys can pay session rent.
 */

export const ER_PROGRAM_ID = new PublicKey("DWF1KGBoW2ZzuZiKFu9oT9H3KMMygowRp3FkXym5mEwU");
export const BASE_ENDPOINT = "https://rpc.magicblock.app/devnet";
export const TEE_ENDPOINT = "https://devnet-tee.magicblock.app";
export const TEE_WS_ENDPOINT = "wss://devnet-tee.magicblock.app";

const SESSION_SEED = "session";
const ORDERS_SEED = "orders";

export function sessionPda(sessionId: BN, player: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from(SESSION_SEED), sessionId.toArrayLike(Buffer, "le", 8), player.toBuffer()],
    ER_PROGRAM_ID,
  )[0];
}

export function ordersPda(sessionId: BN, owner: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from(ORDERS_SEED), sessionId.toArrayLike(Buffer, "le", 8), owner.toBuffer()],
    ER_PROGRAM_ID,
  )[0];
}

function keypairFromEnv(name: string): Keypair | null {
  const raw = process.env[name];
  if (!raw) return null;
  try {
    return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(raw)));
  } catch {
    return null;
  }
}

export function reefKeypair(): Keypair | null {
  return keypairFromEnv("REEF_SECRET_KEY");
}

export function houseKeypair(): Keypair | null {
  return keypairFromEnv("HOUSE_SECRET_KEY");
}

function baseConnection(): Connection {
  return new Connection(BASE_ENDPOINT, "confirmed");
}

async function teeConnection(keypair: Keypair): Promise<Connection> {
  const auth = await getAuthToken(TEE_ENDPOINT, keypair.publicKey, (message) =>
    Promise.resolve(nacl.sign.detached(message, keypair.secretKey)),
  );
  return new Connection(`${TEE_ENDPOINT}?token=${auth.token}`, {
    wsEndpoint: `${TEE_WS_ENDPOINT}?token=${auth.token}`,
    commitment: "confirmed",
  });
}

/** Instruction discriminators — anchor's sha256("global:<name>")[..8], fixed
 * for the deployed program. Computed once at module load. */
async function discriminator(name: string): Promise<Buffer> {
  const bytes = new TextEncoder().encode(`global:${name}`);
  const hash = await crypto.subtle.digest("SHA-256", bytes as never);
  return Buffer.from(new Uint8Array(hash)).subarray(0, 8);
}

/**
 * Seal reef's orders for one round. Recomputes the deterministic reef policy
 * server-side from the client-posted state snapshot — practice mode carries
 * no stake, so trusting the snapshot is an accepted, documented boundary. The
 * seal itself is real: written into reef's permissioned PDA inside the TEE,
 * unreadable to the player's client until the atomic reveal.
 */
export async function sealReefOrders(opts: {
  sessionId: string;
  playerPubkey: string;
  round: number;
  stateSnapshot: GameState;
}): Promise<{ sealed: boolean; tx?: string; error?: string }> {
  const reef = reefKeypair();
  if (!reef) return { sealed: false, error: "reef key not configured" };

  try {
    const sessionId = new BN(opts.sessionId);
    const player = new PublicKey(opts.playerPubkey);

    const orders = reefPlan(opts.stateSnapshot);
    const reefPlayer = opts.stateSnapshot.players.find((p) => p.publicKey === GAMBIT_REEF);
    const tidePlayer = opts.stateSnapshot.players.find((p) => p.publicKey === GAMBIT_TIDE);
    if (!reefPlayer || !tidePlayer) return { sealed: false, error: "snapshot missing captains" };

    const reefShips = {
      sloop: reefPlayer.ships.find((s) => s.type === "sloop")?.id,
      frigate: reefPlayer.ships.find((s) => s.type === "frigate")?.id,
    };
    const tideShips = {
      sloop: tidePlayer.ships.find((s) => s.type === "sloop")?.id,
      frigate: tidePlayer.ships.find((s) => s.type === "frigate")?.id,
    };
    const blob = encodeOrderBlob(opts.round, orders, reefShips, tideShips);

    // Build seal_orders instruction by hand — data = discriminator + sessionId + blob.
    const disc = await discriminator("seal_orders");
    const data = Buffer.concat([
      disc,
      sessionId.toArrayLike(Buffer, "le", 8),
      Buffer.from(blob),
    ]);

    const reefOrdersPda = ordersPda(sessionId, reef.publicKey);
    const keys = [
      { pubkey: sessionPda(sessionId, player), isSigner: false, isWritable: false },
      { pubkey: reefOrdersPda, isSigner: false, isWritable: true },
      { pubkey: reef.publicKey, isSigner: true, isWritable: true },
    ];

    const conn = await teeConnection(reef);
    const tx = new Transaction().add({ keys, programId: ER_PROGRAM_ID, data });
    tx.feePayer = reef.publicKey;
    tx.recentBlockhash = (await conn.getLatestBlockhash()).blockhash;
    const sig = await sendAndConfirmTransaction(conn, tx, [reef], {
      skipPreflight: true,
      commitment: "confirmed",
    });
    return { sealed: true, tx: sig };
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    // A second seal for the same round fails on-chain with AlreadySealed —
    // for the caller that is success: reef's commitment is already binding.
    if (message.includes("AlreadySealed") || message.includes("6000")) {
      return { sealed: true };
    }
    return { sealed: false, error: message.slice(0, 200) || "unknown" };
  }
}

/** Fund a fresh player key with enough devnet lamports for session rent and
 * the create+delegate transaction fee. Idempotent: tops up only when the
 * balance is below the threshold. */
export async function fundPlayerKey(playerPubkey: string): Promise<{
  funded: boolean;
  balance: number;
  error?: string;
}> {
  const house = houseKeypair();
  if (!house) return { funded: false, balance: 0, error: "house key not configured" };
  try {
    const player = new PublicKey(playerPubkey);
    const conn = baseConnection();
    const balance = await conn.getBalance(player);
    const TARGET = 30_000_000; // 0.03 SOL — session rent + permission pre-fund + fees
    const THRESHOLD = 15_000_000;
    if (balance >= THRESHOLD) return { funded: false, balance };
    const tx = new Transaction().add(
      SystemProgram.transfer({
        fromPubkey: house.publicKey,
        toPubkey: player,
        lamports: TARGET - balance,
      }),
    );
    await sendAndConfirmTransaction(conn, tx, [house], { commitment: "confirmed" });
    return { funded: true, balance: TARGET };
  } catch (error) {
    return { funded: false, balance: 0, error: error instanceof Error ? error.message.slice(0, 160) : "unknown" };
  }
}

/** Reef's public key, exposed so the browser can derive the session PDAs and
 * set up permissions with reef as a member. Null when unconfigured — the
 * client treats that as ER-unavailable and plays locally. */
export function reefPublicKey(): string | null {
  return reefKeypair()?.publicKey.toBase58() ?? null;
}
