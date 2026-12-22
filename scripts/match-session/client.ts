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
  getAuthToken,
  AUTHORITY_FLAG,
  TX_LOGS_FLAG,
  PERMISSION_PROGRAM_ID,
  MAGIC_PROGRAM_ID,
  EPHEMERAL_VAULT_ID,
  type Member,
} from "@magicblock-labs/ephemeral-rollups-sdk";
import {
  BASE_ENDPOINT,
  TEE_ENDPOINT,
  TEE_WS_ENDPOINT,
  ER_VALIDATOR,
  PROGRAM_ID,
  SESSION_SEED,
  ORDERS_SEED,
} from "./config";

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

/**
 * One client per identity (player, reef, observer): a base-layer connection
 * plus a lazily authenticated TEE/ER connection — all ER reads/writes go
 * through this identity's auth token, which is what keeps the opponent's
 * sealed orders hidden.
 */
export class SessionClient {
  readonly keypair: Keypair;
  readonly baseConnection: Connection;
  readonly program: Program;
  private teeConnection: Connection | null = null;

  constructor(keypair: Keypair, idl: Record<string, unknown>) {
    this.keypair = keypair;
    this.baseConnection = new Connection(BASE_ENDPOINT, "confirmed");
    const provider = new anchor.AnchorProvider(
      this.baseConnection,
      walletAdapterFrom(keypair) as anchor.Wallet,
      { commitment: "confirmed" },
    );
    const patched = { ...idl, address: PROGRAM_ID.toBase58() };
    this.program = new Program(patched as never, provider);
  }

  get publicKey(): PublicKey {
    return this.keypair.publicKey;
  }

  // ---------- PDAs ----------

  sessionPda(sessionId: BN, player: PublicKey): PublicKey {
    return PublicKey.findProgramAddressSync(
      [
        Buffer.from(SESSION_SEED),
        sessionId.toArrayLike(Buffer, "le", 8),
        player.toBuffer(),
      ],
      this.program.programId,
    )[0];
  }

  ordersPda(sessionId: BN, owner: PublicKey): PublicKey {
    return PublicKey.findProgramAddressSync(
      [
        Buffer.from(ORDERS_SEED),
        sessionId.toArrayLike(Buffer, "le", 8),
        owner.toBuffer(),
      ],
      this.program.programId,
    )[0];
  }

  // ---------- TEE connection ----------

  async teeConn(): Promise<Connection> {
    if (this.teeConnection) return this.teeConnection;
    const auth = await getAuthToken(TEE_ENDPOINT, this.publicKey, (message) =>
      Promise.resolve(nacl.sign.detached(message, this.keypair.secretKey)),
    );
    const base = TEE_ENDPOINT.replace(/\/$/, "");
    const ws = TEE_WS_ENDPOINT.replace(/\/$/, "");
    this.teeConnection = new Connection(`${base}?token=${auth.token}`, {
      wsEndpoint: `${ws}?token=${auth.token}`,
      commitment: "confirmed",
    });
    return this.teeConnection;
  }

  // ---------- tx helpers ----------

  async sendBase(ixs: TransactionInstruction[]): Promise<string> {
    const tx = new Transaction().add(...ixs);
    tx.feePayer = this.publicKey;
    return sendAndConfirmTransaction(this.baseConnection, tx, [this.keypair], {
      skipPreflight: true,
      commitment: "confirmed",
    });
  }

  async sendEr(ixs: TransactionInstruction[]): Promise<string> {
    const conn = await this.teeConn();
    const tx = new Transaction().add(...ixs);
    tx.feePayer = this.publicKey;
    tx.recentBlockhash = (await conn.getLatestBlockhash()).blockhash;
    return sendAndConfirmTransaction(conn, tx, [this.keypair], {
      skipPreflight: true,
      commitment: "confirmed",
    });
  }

  async waitUntilOnEr(pda: PublicKey, timeoutMs = 30_000): Promise<void> {
    const conn = await this.teeConn();
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const info = await conn.getAccountInfo(pda).catch(() => null);
      if (info) return;
      await sleep(500);
    }
    throw new Error(`Account ${pda.toBase58()} not visible on the ER in time`);
  }

  // ---------- session flow ----------

  /** Base layer: create the session with both order PDAs + delegate all three. */
  async createSessionAndDelegate(sessionId: BN, reef: PublicKey): Promise<string> {
    const sessionPda = this.sessionPda(sessionId, this.publicKey);
    const playerOrdersPda = this.ordersPda(sessionId, this.publicKey);
    const reefOrdersPda = this.ordersPda(sessionId, reef);

    const createIx = await this.program.methods
      .createSession(sessionId, reef)
      .accountsPartial({
        session: sessionPda,
        playerOrders: playerOrdersPda,
        reefOrders: reefOrdersPda,
        player: this.publicKey,
        systemProgram: SystemProgram.programId,
      })
      .instruction();

    const delegateIxs: TransactionInstruction[] = [];
    for (const [accountType, pda] of [
      [{ session: { sessionId, player: this.publicKey } }, sessionPda],
      [{ orders: { sessionId, owner: this.publicKey } }, playerOrdersPda],
      [{ orders: { sessionId, owner: reef } }, reefOrdersPda],
    ] as const) {
      delegateIxs.push(
        await this.program.methods
          .delegatePda(accountType as never)
          .accountsPartial({
            bufferPda: delegateBufferPdaFromDelegatedAccountAndOwnerProgram(
              pda,
              this.program.programId,
            ),
            delegationRecordPda: delegationRecordPdaFromDelegatedAccount(pda),
            delegationMetadataPda: delegationMetadataPdaFromDelegatedAccount(pda),
            payer: this.publicKey,
            validator: ER_VALIDATOR,
            pda,
            ownerProgram: this.program.programId,
            delegationProgram: DELEGATION_PROGRAM_ID,
            systemProgram: SystemProgram.programId,
          })
          .instruction(),
      );
    }
    return this.sendBase([createIx, ...delegateIxs]);
  }

  private async initPermissionIx(
    target: PublicKey,
    accountType: Record<string, unknown>,
    members: Member[] | null,
  ): Promise<TransactionInstruction> {
    return this.program.methods
      .initPermission(accountType as never, members as never)
      .accountsPartial({
        permissionedAccount: target,
        permission: permissionPdaFromAccount(target),
        authority: this.publicKey,
        permissionProgram: PERMISSION_PROGRAM_ID,
        ephemeralVault: EPHEMERAL_VAULT_ID,
        magicProgram: MAGIC_PROGRAM_ID,
      })
      .instruction();
  }

  /** ER: initialize all three permissions — session visible to both
   * participants, each order PDA private to its owner alone. */
  async initPermissions(sessionId: BN, reef: PublicKey): Promise<string> {
    const sessionPda = this.sessionPda(sessionId, this.publicKey);
    const playerOrdersPda = this.ordersPda(sessionId, this.publicKey);
    const reefOrdersPda = this.ordersPda(sessionId, reef);
    await this.waitUntilOnEr(sessionPda);
    await this.waitUntilOnEr(playerOrdersPda);
    await this.waitUntilOnEr(reefOrdersPda);

    const member = (pubkey: PublicKey): Member => ({
      flags: AUTHORITY_FLAG | TX_LOGS_FLAG,
      pubkey,
    });

    const ixs = [
      await this.initPermissionIx(
        sessionPda,
        { session: { sessionId, player: this.publicKey } },
        [member(this.publicKey), member(reef)],
      ),
      await this.initPermissionIx(
        playerOrdersPda,
        { orders: { sessionId, owner: this.publicKey } },
        [member(this.publicKey)],
      ),
      await this.initPermissionIx(
        reefOrdersPda,
        { orders: { sessionId, owner: reef } },
        [member(reef)],
      ),
    ];
    return this.sendEr(ixs);
  }

  /** ER: seal this round's orders — hidden inside the TEE. */
  async sealOrders(sessionId: BN, blob: number[]): Promise<string> {
    const ix = await this.program.methods
      .sealOrders(sessionId, blob)
      .accountsPartial({
        session: this.sessionPda(sessionId, this.program.provider.publicKey!),
        orders: this.ordersPda(sessionId, this.publicKey),
        owner: this.publicKey,
      })
      .instruction();
    return this.sendEr([ix]);
  }

  /** ER: seal orders as a specific owner whose session belongs to `player`. */
  async sealOrdersAs(sessionId: BN, player: PublicKey, blob: number[]): Promise<string> {
    const ix = await this.program.methods
      .sealOrders(sessionId, blob)
      .accountsPartial({
        session: this.sessionPda(sessionId, player),
        orders: this.ordersPda(sessionId, this.publicKey),
        owner: this.publicKey,
      })
      .instruction();
    return this.sendEr([ix]);
  }

  private roundAccounts(sessionId: BN, player: PublicKey, reef: PublicKey) {
    const sessionPda = this.sessionPda(sessionId, player);
    const playerOrdersPda = this.ordersPda(sessionId, player);
    const reefOrdersPda = this.ordersPda(sessionId, reef);
    return {
      session: sessionPda,
      playerOrders: playerOrdersPda,
      reefOrders: reefOrdersPda,
      permissionSession: permissionPdaFromAccount(sessionPda),
      permissionPlayerOrders: permissionPdaFromAccount(playerOrdersPda),
      permissionReefOrders: permissionPdaFromAccount(reefOrdersPda),
      payer: this.publicKey,
      permissionProgram: PERMISSION_PROGRAM_ID,
      ephemeralVault: EPHEMERAL_VAULT_ID,
      magicProgram: MAGIC_PROGRAM_ID,
    };
  }

  /** ER: reveal the round once both sides sealed — atomic permission flip. */
  async revealRound(sessionId: BN, player: PublicKey, reef: PublicKey): Promise<string> {
    const ix = await this.program.methods
      .revealRound()
      .accountsPartial(this.roundAccounts(sessionId, player, reef) as never)
      .instruction();
    return this.sendEr([ix]);
  }

  /** ER: advance — clear orders and re-privatize, or complete after round 5. */
  async nextRound(sessionId: BN, player: PublicKey, reef: PublicKey): Promise<string> {
    const ix = await this.program.methods
      .nextRound()
      .accountsPartial(this.roundAccounts(sessionId, player, reef) as never)
      .instruction();
    return this.sendEr([ix]);
  }

  /** ER: commit + undelegate everything back to base layer. */
  async finalizeMatch(sessionId: BN, player: PublicKey, reef: PublicKey): Promise<string> {
    const ix = await this.program.methods
      .finalizeMatch()
      .accountsPartial({
        payer: this.publicKey,
        session: this.sessionPda(sessionId, player),
        playerOrders: this.ordersPda(sessionId, player),
        reefOrders: this.ordersPda(sessionId, reef),
        magicProgram: MAGIC_PROGRAM_ID,
        magicContext: MAGIC_CONTEXT_ID,
      } as never)
      .instruction();
    return this.sendEr([ix]);
  }

  // ---------- reads ----------

  decodeSession(data: Buffer) {
    return this.program.coder.accounts.decode("matchSession", data) as never;
  }

  decodeOrdersAccount(data: Buffer): { round: number; blob: number[] | null; owner: PublicKey } {
    return this.program.coder.accounts.decode("sealedOrders", data) as never;
  }

  /** Read an account through this identity's TEE token — returns null if the
   * permission account hides it from us. */
  async fetchErRaw(pda: PublicKey): Promise<Buffer | null> {
    const conn = await this.teeConn();
    const info = await conn.getAccountInfo(pda).catch(() => null);
    return info ? Buffer.from(info.data) : null;
  }

  async fetchSessionBase(sessionId: BN, player: PublicKey) {
    const info = await this.baseConnection.getAccountInfo(this.sessionPda(sessionId, player));
    return info ? this.decodeSession(Buffer.from(info.data)) : null;
  }
}
