import * as anchor from "@coral-xyz/anchor";
import { BN, Program } from "@coral-xyz/anchor";
import {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import * as nacl from "tweetnacl";
import {
  permissionPdaFromAccount,
  delegateBufferPdaFromDelegatedAccountAndOwnerProgram,
  delegationRecordPdaFromDelegatedAccount,
  delegationMetadataPdaFromDelegatedAccount,
  DELEGATION_PROGRAM_ID,
  MAGIC_CONTEXT_ID,
  MAGIC_PROGRAM_ID,
  EPHEMERAL_VAULT_ID,
  PERMISSION_PROGRAM_ID,
  getAuthToken,
  AUTHORITY_FLAG,
  TX_LOGS_FLAG,
} from "@magicblock-labs/ephemeral-rollups-sdk";
import type { Member } from "@magicblock-labs/ephemeral-rollups-sdk";
import { Buffer as BufferImport } from "buffer";
import idlJson from "./idl/pir8_match_session.json";

// Turbopack does not polyfill node globals; anchor and the PDA derivations
// need Buffer in the browser. Importing the package and pinning the global
// covers both direct use and libraries that reference it free-floating.
if (typeof globalThis !== "undefined" && !(globalThis as never as { Buffer?: unknown }).Buffer) {
  (globalThis as never as { Buffer: unknown }).Buffer = BufferImport;
}

/**
 * Browser-side driver for ER-integrated practice matches. The lifecycle:
 *
 *   begin()    — recover/generate a devnet player key, ask the reef-signer
 *                service to fund it, then create + delegate the session and
 *                initialize permissions in the background while the player
 *                plans round 1.
 *   sealRound()— seal the player's paired orders inside the TEE, wait for the
 *                service to seal reef's independently, then call reveal_round
 *                and read both sides' orders back from the chain transcript.
 *   finalize() — after round 5, commit everything back to base layer; the
 *                session account becomes the inspectable match receipt.
 *
 * Every step can fail — ER infra, funding, latency. The contract with the
 * caller is strict: any failure rejects the promise and the caller falls
 * back to purely local resolution. The game never breaks for the chain.
 */

export const ER_PROGRAM_ID = new PublicKey("DWF1KGBoW2ZzuZiKFu9oT9H3KMMygowRp3FkXym5mEwU");
const BASE_ENDPOINT = "https://rpc.magicblock.app/devnet";
const TEE_ENDPOINT = "https://devnet-tee.magicblock.app";
const TEE_WS_ENDPOINT = "wss://devnet-tee.magicblock.app";
const ER_VALIDATOR = new PublicKey("MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo");

const SESSION_SEED = "session";
const ORDERS_SEED = "orders";
const KEY_STORAGE = "pir8.erPlayerKey.v1";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function walletAdapterFrom(keypair: Keypair) {
  return {
    publicKey: keypair.publicKey,
    signTransaction: async (tx: Transaction) => {
      tx.sign(keypair);
      return tx;
    },
    signAllTransactions: async (txs: Transaction[]) => {
      txs.forEach((tx) => tx.sign(keypair));
      return txs;
    },
  };
}

export function getOrCreatePlayerKeypair(): Keypair {
  try {
    const raw = window.localStorage.getItem(KEY_STORAGE);
    if (raw) return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(raw)));
  } catch {
    // fall through to a fresh key
  }
  const kp = Keypair.generate();
  try {
    window.localStorage.setItem(KEY_STORAGE, JSON.stringify(Array.from(kp.secretKey)));
  } catch {
    // storage unavailable — the key lives for this session only
  }
  return kp;
}

export class ErMatchSession {
  readonly player: Keypair;
  readonly reef: PublicKey;
  readonly sessionId: BN;
  private readonly program: Program;
  private readonly baseConnection: Connection;
  private tee: Connection | null = null;
  /** null until the background begin() finishes; false if it failed. */
  ready: boolean | null = null;

  constructor(player: Keypair, reef: PublicKey, sessionId: BN) {
    this.player = player;
    this.reef = reef;
    this.sessionId = sessionId;
    this.baseConnection = new Connection(BASE_ENDPOINT, "confirmed");
    const provider = new anchor.AnchorProvider(
      this.baseConnection,
      walletAdapterFrom(player) as never,
      { commitment: "confirmed" },
    );
    this.program = new Program(
      { ...(idlJson as object), address: ER_PROGRAM_ID.toBase58() } as never,
      provider,
    );
  }

  sessionPda(): PublicKey {
    return PublicKey.findProgramAddressSync(
      [Buffer.from(SESSION_SEED), this.sessionId.toArrayLike(Buffer, "le", 8), this.player.publicKey.toBuffer()],
      ER_PROGRAM_ID,
    )[0];
  }

  ordersPda(owner: PublicKey): PublicKey {
    return PublicKey.findProgramAddressSync(
      [Buffer.from(ORDERS_SEED), this.sessionId.toArrayLike(Buffer, "le", 8), owner.toBuffer()],
      ER_PROGRAM_ID,
    )[0];
  }

  private async teeConn(): Promise<Connection> {
    if (this.tee) return this.tee;
    const auth = await getAuthToken(TEE_ENDPOINT, this.player.publicKey, (message) =>
      Promise.resolve(nacl.sign.detached(message, this.player.secretKey)),
    );
    this.tee = new Connection(`${TEE_ENDPOINT}?token=${auth.token}`, {
      wsEndpoint: `${TEE_WS_ENDPOINT}?token=${auth.token}`,
      commitment: "confirmed",
    });
    return this.tee;
  }

  // The repo shims anchor's types loosely; the runtime shapes are proven by
  // scripts/match-session — a single cast boundary keeps call sites readable.
  private get methods(): any {
    return this.program.methods;
  }

  private async sendBase(ixs: TransactionInstruction[]): Promise<string> {
    const tx = new Transaction().add(...ixs);
    tx.feePayer = this.player.publicKey;
    return sendAndConfirmTransaction(this.baseConnection, tx, [this.player], {
      skipPreflight: true,
      commitment: "confirmed",
    });
  }

  private async sendEr(ixs: TransactionInstruction[]): Promise<string> {
    const conn = await this.teeConn();
    const tx = new Transaction().add(...ixs);
    tx.feePayer = this.player.publicKey;
    tx.recentBlockhash = (await conn.getLatestBlockhash()).blockhash;
    return sendAndConfirmTransaction(conn, tx, [this.player], {
      skipPreflight: true,
      commitment: "confirmed",
    });
  }

  /** Ask the service to fund the player key, then create + delegate +
   * initialize permissions. Resolves true when the session is usable. */
  async begin(): Promise<boolean> {
    try {
      const fund = await fetch("/api/gambit-er/fund", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ playerPubkey: this.player.publicKey.toBase58() }),
      }).then((r) => r.json());
      if (fund.error) throw new Error(`fund: ${fund.error}`);

      const sessionPda = this.sessionPda();
      const playerOrders = this.ordersPda(this.player.publicKey);
      const reefOrders = this.ordersPda(this.reef);

      const createIx = await this.methods
        .createSession(this.sessionId, this.reef)
        .accountsPartial({
          session: sessionPda,
          playerOrders,
          reefOrders,
          player: this.player.publicKey,
          systemProgram: SystemProgram.programId,
        })
        .instruction();

      const delegateIxs: TransactionInstruction[] = [];
      for (const [accountType, pda] of [
        [{ session: { sessionId: this.sessionId, player: this.player.publicKey } }, sessionPda],
        [{ orders: { sessionId: this.sessionId, owner: this.player.publicKey } }, playerOrders],
        [{ orders: { sessionId: this.sessionId, owner: this.reef } }, reefOrders],
      ] as const) {
        delegateIxs.push(
          await this.methods
            .delegatePda(accountType as never)
            .accountsPartial({
              bufferPda: delegateBufferPdaFromDelegatedAccountAndOwnerProgram(pda, ER_PROGRAM_ID),
              delegationRecordPda: delegationRecordPdaFromDelegatedAccount(pda),
              delegationMetadataPda: delegationMetadataPdaFromDelegatedAccount(pda),
              payer: this.player.publicKey,
              validator: ER_VALIDATOR,
              pda,
              ownerProgram: ER_PROGRAM_ID,
              delegationProgram: DELEGATION_PROGRAM_ID,
              systemProgram: SystemProgram.programId,
            })
            .instruction(),
        );
      }
      await this.sendBase([createIx, ...delegateIxs]);

      // Wait for propagation, then initialize permissions inside the ER.
      const conn = await this.teeConn();
      const deadline = Date.now() + 30_000;
      for (;;) {
        const visible = await conn.getAccountInfo(sessionPda).catch(() => null);
        if (visible) break;
        if (Date.now() > deadline) throw new Error("session did not propagate to the ER");
        await sleep(600);
      }

      const member = (pubkey: PublicKey): Member => ({
        flags: AUTHORITY_FLAG | TX_LOGS_FLAG,
        pubkey,
      });
      const permIx = async (target: PublicKey, accountType: never, members: Member[]) =>
        this.methods
          .initPermission(accountType, members as never)
          .accountsPartial({
            permissionedAccount: target,
            permission: permissionPdaFromAccount(target),
            authority: this.player.publicKey,
            permissionProgram: PERMISSION_PROGRAM_ID,
            ephemeralVault: EPHEMERAL_VAULT_ID,
            magicProgram: MAGIC_PROGRAM_ID,
          })
          .instruction();

      await this.sendEr([
        await permIx(
          sessionPda,
          { session: { sessionId: this.sessionId, player: this.player.publicKey } } as never,
          [member(this.player.publicKey), member(this.reef)],
        ),
        await permIx(
          playerOrders,
          { orders: { sessionId: this.sessionId, owner: this.player.publicKey } } as never,
          [member(this.player.publicKey)],
        ),
        await permIx(
          reefOrders,
          { orders: { sessionId: this.sessionId, owner: this.reef } } as never,
          [member(this.reef)],
        ),
      ]);

      this.ready = true;
      return true;
    } catch (error) {
      console.warn("[er-session] begin failed — playing locally:", error);
      this.ready = false;
      return false;
    }
  }

  /** Seal the player's orders for the current round. */
  async sealPlayerOrders(blob: number[]): Promise<void> {
    const ix = await this.methods
      .sealOrders(this.sessionId, blob)
      .accountsPartial({
        session: this.sessionPda(),
        orders: this.ordersPda(this.player.publicKey),
        owner: this.player.publicKey,
      })
      .instruction();
    await this.sendEr([ix]);
  }

  /** Trigger the atomic reveal once both sides have sealed. */
  async reveal(): Promise<void> {
    const sessionPda = this.sessionPda();
    const playerOrders = this.ordersPda(this.player.publicKey);
    const reefOrders = this.ordersPda(this.reef);
    const ix = await this.methods
      .revealRound()
      .accountsPartial({
        session: sessionPda,
        playerOrders,
        reefOrders,
        permissionSession: permissionPdaFromAccount(sessionPda),
        permissionPlayerOrders: permissionPdaFromAccount(playerOrders),
        permissionReefOrders: permissionPdaFromAccount(reefOrders),
        payer: this.player.publicKey,
        permissionProgram: PERMISSION_PROGRAM_ID,
        ephemeralVault: EPHEMERAL_VAULT_ID,
        magicProgram: MAGIC_PROGRAM_ID,
      } as never)
      .instruction();
    await this.sendEr([ix]);
  }

  /** Advance the session after a reveal — re-privatizes for the next round
   * or completes the session after the final one. */
  async nextRound(): Promise<void> {
    const sessionPda = this.sessionPda();
    const playerOrders = this.ordersPda(this.player.publicKey);
    const reefOrders = this.ordersPda(this.reef);
    const ix = await this.methods
      .nextRound()
      .accountsPartial({
        session: sessionPda,
        playerOrders,
        reefOrders,
        permissionSession: permissionPdaFromAccount(sessionPda),
        permissionPlayerOrders: permissionPdaFromAccount(playerOrders),
        permissionReefOrders: permissionPdaFromAccount(reefOrders),
        payer: this.player.publicKey,
        permissionProgram: PERMISSION_PROGRAM_ID,
        ephemeralVault: EPHEMERAL_VAULT_ID,
        magicProgram: MAGIC_PROGRAM_ID,
      } as never)
      .instruction();
    await this.sendEr([ix]);
  }

  /** Commit everything back to base layer — the match receipt. */
  async finalize(): Promise<string> {
    const ix = await this.methods
      .finalizeMatch()
      .accountsPartial({
        payer: this.player.publicKey,
        session: this.sessionPda(),
        playerOrders: this.ordersPda(this.player.publicKey),
        reefOrders: this.ordersPda(this.reef),
        magicProgram: MAGIC_PROGRAM_ID,
        magicContext: MAGIC_CONTEXT_ID,
      } as never)
      .instruction();
    return this.sendEr([ix]);
  }

  /** Read the session transcript from the ER. Returns the raw account data;
   * decoding stays with the caller via the anchor coder. */
  async readSession(): Promise<{
    transcript: { player: number[]; reef: number[] }[];
  } | null> {
    const conn = await this.teeConn();
    const info = await conn.getAccountInfo(this.sessionPda()).catch(() => null);
    if (!info) return null;
    return this.program.coder.accounts.decode("matchSession", Buffer.from(info.data)) as never;
  }

  explorerUrl(): string {
    return `https://explorer.solana.com/address/${this.sessionPda().toBase58()}?cluster=devnet`;
  }
}

/** Fetch reef's public key from the service. Null means ER-unavailable. */
export async function fetchReefPublicKey(): Promise<PublicKey | null> {
  try {
    const res = await fetch("/api/gambit-er/config");
    const body = await res.json();
    return body?.reefPublicKey ? new PublicKey(body.reefPublicKey) : null;
  } catch {
    return null;
  }
}
