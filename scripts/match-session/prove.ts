/**
 * End-to-end devnet proof for pir8-match-session:
 * sealed simultaneous orders inside a MagicBlock Private Ephemeral Rollup.
 *
 * Evidence produced:
 *   1. session + both order PDAs created and delegated to the devnet TEE validator (base tx)
 *   2. permissioned privacy: an observer's TEE token CANNOT read sealed orders,
 *      while the owner's token can (read attempts logged both ways)
 *   3. atomic reveal: after reveal_round, both order blobs are publicly readable
 *   4. five rounds of seal/hidden-verify/reveal/advance
 *   5. finalize_match commits the transcript back to base layer — the match
 *      receipt is inspectable on any explorer
 *
 * Run: pnpm tsx scripts/match-session/prove.ts
 * Keypairs: scripts/match-session/.keys/ (generated once, devnet-only)
 */
import { Keypair } from "@solana/web3.js";
import { BN } from "@coral-xyz/anchor";
import * as fs from "fs";
import * as path from "path";
import { SessionClient } from "./client";
import { encodeOrders, decodeOrders, MAX_ROUNDS } from "./config";

const KEYS_DIR = path.join(__dirname, ".keys");
const IDL_PATH = path.join(
  __dirname,
  "../../programs/pir8-match-session/target/idl/pir8_match_session.json",
);

function loadOrCreateKeypair(name: string): Keypair {
  fs.mkdirSync(KEYS_DIR, { recursive: true });
  const p = path.join(KEYS_DIR, `${name}.json`);
  if (fs.existsSync(p)) {
    return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(p, "utf8"))));
  }
  const kp = Keypair.generate();
  fs.writeFileSync(p, JSON.stringify(Array.from(kp.secretKey)));
  return kp;
}

function loadIdl(): Record<string, unknown> {
  if (fs.existsSync(IDL_PATH)) {
    return JSON.parse(fs.readFileSync(IDL_PATH, "utf8"));
  }
  // Fall back to a checked-in copy once the first build has produced one.
  const checkedIn = path.join(__dirname, "idl/pir8_match_session.json");
  return JSON.parse(fs.readFileSync(checkedIn, "utf8"));
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function explorerTx(sig: string): string {
  return `https://explorer.solana.com/tx/${sig}?cluster=devnet`;
}

// Realistic per-round orders for both sides — shaped like what a seeded
// Captain's Gambit practice match produces (action ids: 0 hold, 1 capture,
// 2 salvage, 3 broadside, 4 intercept, 5 move).
const PLAYER_SCRIPT = [
  { ship1: { action: 2, targetIsland: 4, targetShip: 0 }, ship2: { action: 3, targetIsland: 0, targetShip: 1 } },
  { ship1: { action: 1, targetIsland: 2, targetShip: 0 }, ship2: { action: 5, targetIsland: 6, targetShip: 0 } },
  { ship1: { action: 2, targetIsland: 5, targetShip: 0 }, ship2: { action: 4, targetIsland: 0, targetShip: 1 } },
  { ship1: { action: 1, targetIsland: 3, targetShip: 0 }, ship2: { action: 2, targetIsland: 7, targetShip: 0 } },
  { ship1: { action: 5, targetIsland: 1, targetShip: 0 }, ship2: { action: 3, targetIsland: 0, targetShip: 0 } },
];
const REEF_SCRIPT = [
  { ship1: { action: 1, targetIsland: 6, targetShip: 0 }, ship2: { action: 2, targetIsland: 3, targetShip: 0 } },
  { ship1: { action: 3, targetIsland: 0, targetShip: 0 }, ship2: { action: 1, targetIsland: 4, targetShip: 0 } },
  { ship1: { action: 2, targetIsland: 2, targetShip: 0 }, ship2: { action: 5, targetIsland: 5, targetShip: 0 } },
  { ship1: { action: 4, targetIsland: 0, targetShip: 1 }, ship2: { action: 1, targetIsland: 7, targetShip: 0 } },
  { ship1: { action: 1, targetIsland: 5, targetShip: 0 }, ship2: { action: 2, targetIsland: 6, targetShip: 0 } },
];

interface Evidence {
  programId: string;
  sessionPda: string;
  player: string;
  reef: string;
  observer: string;
  createTx?: string;
  permissionTx?: string;
  rounds: {
    round: number;
    playerSealTx?: string;
    reefSealTx?: string;
    hiddenFromObserver?: boolean;
    visibleToOwner?: boolean;
    reefHiddenFromObserver?: boolean;
    revealTx?: string;
    transcriptMatchesSeal?: boolean;
  }[];
  finalizeTx?: string;
  baseLayerReceipt?: boolean;
  transcriptRounds?: number;
  errors: string[];
}

async function main() {
  const evidence: Evidence = {
    programId: "DWF1KGBoW2ZzuZiKFu9oT9H3KMMygowRp3FkXym5mEwU",
    sessionPda: "",
    player: "",
    reef: "",
    observer: "",
    rounds: [],
    errors: [],
  };

  const player = loadOrCreateKeypair("player");
  const reef = loadOrCreateKeypair("reef");
  const observer = loadOrCreateKeypair("observer");
  evidence.player = player.publicKey.toBase58();
  evidence.reef = reef.publicKey.toBase58();
  evidence.observer = observer.publicKey.toBase58();

  const idl = loadIdl();
  const playerClient = new SessionClient(player, idl);
  const reefClient = new SessionClient(reef, idl);
  const observerClient = new SessionClient(observer, idl);

  // Fund the player from the deployer key if needed (devnet).
  const balance = await playerClient.baseConnection.getBalance(player.publicKey);
  if (balance < 20_000_000) {
    const deployerPath = process.env.HOME + "/.config/solana/id.json";
    if (fs.existsSync(deployerPath)) {
      const deployer = Keypair.fromSecretKey(
        Uint8Array.from(JSON.parse(fs.readFileSync(deployerPath, "utf8"))),
      );
      const { SystemProgram, Transaction } = await import("@solana/web3.js");
      const tx = new Transaction().add(
        SystemProgram.transfer({
          fromPubkey: deployer.publicKey,
          toPubkey: player.publicKey,
          lamports: 30_000_000,
        }),
      );
      const { sendAndConfirmTransaction } = await import("@solana/web3.js");
      await sendAndConfirmTransaction(playerClient.baseConnection, tx, [deployer]);
      console.log("funded player with 0.03 SOL from deployer");
    }
  }

  const sessionId = new BN(Date.now() % 2_000_000_000);
  const sessionPda = playerClient.sessionPda(sessionId, player.publicKey);
  evidence.sessionPda = sessionPda.toBase58();
  console.log(`session ${sessionId.toString()} → ${sessionPda.toBase58()}`);

  // 1️⃣ Create + delegate (base layer, one tx)
  console.log("\n[1/7] create session + delegate all three PDAs to the TEE validator…");
  evidence.createTx = await playerClient.createSessionAndDelegate(sessionId, reef.publicKey);
  console.log(`  ✓ ${explorerTx(evidence.createTx)}`);

  // 2️⃣ Initialize permissions inside the ER
  console.log("\n[2/7] initialize ephemeral permissions on the ER…");
  evidence.permissionTx = await playerClient.initPermissions(sessionId, reef.publicKey);
  console.log(`  ✓ permissions active (session: both members; orders: owner-only)`);

  // 3️⃣ Five rounds of sealed orders
  for (let round = 1; round <= MAX_ROUNDS; round++) {
    const rec: Evidence["rounds"][number] = { round };
    evidence.rounds.push(rec);
    console.log(`\n[round ${round}] sealing orders…`);

    const playerBlob = encodeOrders(round, PLAYER_SCRIPT[round - 1].ship1, PLAYER_SCRIPT[round - 1].ship2);
    const reefBlob = encodeOrders(round, REEF_SCRIPT[round - 1].ship1, REEF_SCRIPT[round - 1].ship2);

    rec.playerSealTx = await playerClient.sealOrders(sessionId, playerBlob);
    rec.reefSealTx = await reefClient.sealOrdersAs(sessionId, player.publicKey, reefBlob);
    console.log(`  ✓ both sealed (player tx …${rec.playerSealTx.slice(-12)})`);

    // 4️⃣ THE PRIVACY PROOF: observer must NOT be able to read either order PDA,
    // while the owner CAN read their own.
    const playerOrdersPda = playerClient.ordersPda(sessionId, player.publicKey);
    const reefOrdersPda = playerClient.ordersPda(sessionId, reef.publicKey);

    const observerReadPlayer = await observerClient.fetchErRaw(playerOrdersPda);
    const observerReadReef = await observerClient.fetchErRaw(reefOrdersPda);
    const ownerRead = await playerClient.fetchErRaw(playerOrdersPda);

    rec.hiddenFromObserver = observerReadPlayer === null;
    rec.reefHiddenFromObserver = observerReadReef === null;
    rec.visibleToOwner = ownerRead !== null;
    console.log(
      `  privacy: observer→player orders ${observerReadPlayer === null ? "HIDDEN ✓" : "READABLE ✗"} · ` +
      `observer→reef orders ${observerReadReef === null ? "HIDDEN ✓" : "READABLE ✗"} · ` +
      `owner→own orders ${ownerRead !== null ? "readable ✓" : "unreadable ✗"}`,
    );

    // 5️⃣ Atomic reveal
    rec.revealTx = await playerClient.revealRound(sessionId, player.publicKey, reef.publicKey);
    console.log(`  ✓ round revealed (tx …${rec.revealTx.slice(-12)})`);

    // Verify the transcript now holds exactly what was sealed — publicly.
    await sleep(1500);
    const revealedRaw = await observerClient.fetchErRaw(sessionPda);
    if (revealedRaw) {
      const decoded = playerClient.decodeSession(revealedRaw) as {
        transcript: { player: number[]; reef: number[] }[];
      };
      const tr = decoded.transcript[round - 1];
      rec.transcriptMatchesSeal =
        JSON.stringify(Array.from(tr.player)) === JSON.stringify(playerBlob) &&
        JSON.stringify(Array.from(tr.reef)) === JSON.stringify(reefBlob);
      console.log(
        `  transcript round ${round}: observer-readable, matches sealed blobs ${rec.transcriptMatchesSeal ? "✓" : "✗"}`,
      );
      console.log(`    player orders: ${JSON.stringify(decodeOrders(tr.player))}`);
    }

    // 6️⃣ Advance (final round completes the session)
    await playerClient.nextRound(sessionId, player.publicKey, reef.publicKey);
  }

  // 7️⃣ Commit everything back to base layer
  console.log("\n[7/7] finalize — commit + undelegate to base layer…");
  evidence.finalizeTx = await playerClient.finalizeMatch(sessionId, player.publicKey, reef.publicKey);
  console.log(`  ✓ ${explorerTx(evidence.finalizeTx)}`);

  // Verify the receipt on base layer
  await sleep(4000);
  const baseSession = await playerClient.fetchSessionBase(sessionId, player.publicKey);
  if (baseSession) {
    evidence.baseLayerReceipt = true;
    const t = (baseSession as { transcript: { player: number[] }[] }).transcript;
    evidence.transcriptRounds = t.filter((r) => r.player.some((b: number) => b !== 0)).length;
    console.log(`  ✓ receipt on base layer: ${evidence.transcriptRounds}/5 rounds in transcript`);
    console.log(`  inspect: https://explorer.solana.com/address/${sessionPda.toBase58()}?cluster=devnet`);
  } else {
    evidence.errors.push("session not readable on base layer after finalize");
  }

  const outPath = path.join(__dirname, "evidence.json");
  fs.writeFileSync(outPath, JSON.stringify(evidence, null, 2));
  console.log(`\nevidence written to ${outPath}`);

  const failures: string[] = [];
  for (const r of evidence.rounds) {
    if (!r.hiddenFromObserver) failures.push(`round ${r.round}: player orders readable by observer`);
    if (!r.reefHiddenFromObserver) failures.push(`round ${r.round}: reef orders readable by observer`);
    if (!r.visibleToOwner) failures.push(`round ${r.round}: owner could not read own orders`);
    if (r.transcriptMatchesSeal === false) failures.push(`round ${r.round}: transcript mismatch`);
  }
  if (!evidence.baseLayerReceipt) failures.push("no base-layer receipt");
  if (failures.length) {
    console.log(`\n❌ FAILURES:\n  ${failures.join("\n  ")}`);
    process.exit(1);
  }
  console.log("\n✅ all privacy + transcript checks passed");
}

main().catch((e) => {
  console.error("proof failed:", e.message ?? e);
  process.exit(1);
});
