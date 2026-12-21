// Submit a devnet request and certify a separate finalized MagicBlock callback.
// --preview <payer> <game-id> <seed> simulates one atomic high-priority probe
// without loading a wallet. --send-once with the same arguments signs it.
// Without arguments the original (signing) standard-priority probe is used.
// Env: WALLET, VRF_QUEUE, WAIT_S (default 90), ATTEMPTS (default 1, max 4).
import anchor from "@coral-xyz/anchor";
import { PublicKey } from "@solana/web3.js";
import { randomInt } from "node:crypto";
import fs from "fs";
import { inspectWeatherReceipt } from "../src/lib/server/weatherReceipt.mjs";

const IDL = JSON.parse(
  fs.readFileSync(new URL("../public/idl/pir8_game.json", import.meta.url), "utf8")
);
const PROGRAM_ID = new PublicKey(IDL.address);
const BASE_QUEUE = "Cuj97ggrhhidhbu39TijNVqE74xvKJ69gDervRUXAxGh";
const [mode, payer, id, callerSeed] = process.argv.slice(2);
const once = mode === "--preview" || mode === "--send-once";
if (mode !== undefined && (!once || process.argv.length !== 6 ||
    !/^\d{1,9}$/.test(id) || !/^[1-9]\d{0,2}$/.test(callerSeed) || Number(callerSeed) > 255)) {
  throw new Error("Usage: prove-weather-vrf.mjs [--preview|--send-once <payer> <game-id> <seed 1..255>]");
}
const QUEUE = new PublicKey(once ? BASE_QUEUE : process.env.VRF_QUEUE || BASE_QUEUE);
const loadWallet = () => anchor.web3.Keypair.fromSecretKey(
  Uint8Array.from(
    JSON.parse(
      fs.readFileSync(
        process.env.WALLET || process.env.HOME + "/.config/solana/id.json",
        "utf8"
      )
    )
  )
);
const connection = new anchor.web3.Connection("https://api.devnet.solana.com", "confirmed");
// Validate tuning BEFORE spending a game account.
const ATTEMPTS = once ? 1 : Number(process.env.ATTEMPTS || "1");
const WAIT_S = Number(process.env.WAIT_S || "90");
if (!Number.isInteger(ATTEMPTS) || ATTEMPTS < 1 || ATTEMPTS > 4) {
  console.error("ATTEMPTS must be an integer between 1 and 4 (default 1; opt in explicitly)");
  process.exit(2);
}
if (!Number.isInteger(WAIT_S) || WAIT_S < 10 || WAIT_S > 600) {
  console.error("WAIT_S must be an integer between 10 and 600");
  process.exit(2);
}

const wallet = once ? null : loadWallet();
const authority = once ? new PublicKey(payer) : wallet.publicKey;
const provider = once ? { connection } :
  new anchor.AnchorProvider(connection, new anchor.Wallet(wallet), { commitment: "confirmed" });
const program = new anchor.Program(IDL, provider);
const gameId = new anchor.BN(once ? id : Date.now() % 1_000_000_000);
const [gamePda] = PublicKey.findProgramAddressSync(
  [Buffer.from("pirate_game"), gameId.toArrayLike(Buffer, "le", 8)],
  PROGRAM_ID
);
const [weatherPda] = PublicKey.findProgramAddressSync(
  [Buffer.from("weather"), gamePda.toBytes()],
  PROGRAM_ID
);
console.log("game:", gamePda.toBase58(), "id:", gameId.toString(), "tracker:", weatherPda.toBase58());

const create = program.methods
  .createGame(gameId, { casual: {} })
  .accounts({
    game: gamePda,
    authority,
    systemProgram: anchor.web3.SystemProgram.programId,
  });
if (!once) {
  const createTx = await create.rpc();
  console.log("game created:", `https://explorer.solana.com/tx/${createTx}?cluster=devnet`);
}

async function atomicProbe(request) {
  if (PROGRAM_ID.toBase58() !== "2TZwkCc8ffz7NGWYF3koXyRm75DHq9VL9kvHxXZu8kLy" ||
      await connection.getGenesisHash() !== "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG") {
    throw new Error("Expected canonical PIR8 on Solana devnet");
  }
  const block = await connection.getLatestBlockhash("confirmed");
  const message = new anchor.web3.TransactionMessage({
    payerKey: authority,
    recentBlockhash: block.blockhash,
    instructions: [await create.instruction(), await request.instruction()],
  }).compileToLegacyMessage();
  const transaction = new anchor.web3.VersionedTransaction(message);
  const { value: simulation } = await connection.simulateTransaction(transaction, {
    sigVerify: false, commitment: "confirmed",
  });
  if (simulation.err) throw new Error(`Simulation failed: ${JSON.stringify(simulation.err)}`);
  // A single signature, two account deposits, and one scoped priority request.
  // A missing balance report or any change to the quote requires a new review.
  const expected = new Map([
    [authority.toBase58(), -27_958_375], [gamePda.toBase58(), 26_697_600],
    [weatherPda.toBase58(), 455_775], [BASE_QUEUE, 800_000],
  ]);
  if (message.header.numRequiredSignatures !== 1 || simulation.fee !== 5000 ||
      message.accountKeys.some((key, i) =>
        simulation.postBalances?.[i] - simulation.preBalances?.[i] !== (expected.get(key.toBase58()) ?? 0))) {
    throw new Error("Unexpected simulation costs; not signing");
  }
  console.log("Unsigned devnet simulation passed: 27,958,375 lamports including rent and fees.");
  if (mode === "--preview") return null;
  const signer = loadWallet();
  if (!signer.publicKey.equals(authority)) throw new Error("Signer does not match the approved public payer");
  transaction.sign([signer]);
  const signature = await connection.sendTransaction(transaction, {
    skipPreflight: false, preflightCommitment: "confirmed",
  });
  console.log(`Submitted: https://explorer.solana.com/tx/${signature}?cluster=devnet`);
  const result = await connection.confirmTransaction({ ...block, signature }, "finalized");
  if (result.value.err) throw new Error(`Transaction failed: ${JSON.stringify(result.value.err)}`);
  return signature;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fulfilled = false;
const usedSeeds = new Set();
// Last weather account seen inside the poll loop — re-reads after the poll
// could race a settlement and contradict the result we already reported.
let lastObserved = null;

for (let a = 0; a < ATTEMPTS && !fulfilled; a++) {
  // Distinct non-zero caller seed per attempt, so attempts can never alias.
  let seed;
  do {
    seed = once ? Number(callerSeed) : randomInt(1, 256);
  } while (usedSeeds.has(seed));
  usedSeeds.add(seed);
  // Anchor method name is camelCased by the client: requestWeatherRandomness
  const request = program.methods
    .requestWeatherRandomness(seed, once)
    .accounts({
      game: gamePda,
      weather: weatherPda,
      authority,
      oracleQueue: QUEUE,
      systemProgram: anchor.web3.SystemProgram.programId,
    });
  const tx = once ? await atomicProbe(request) : await request.rpc();
  if (!tx) process.exit(0);
  console.log(`attempt ${a + 1}: seed=${seed} tx=${tx}`);
  console.log(`  https://explorer.solana.com/tx/${tx}?cluster=devnet`);

  for (let s = 0; s < WAIT_S; s += 5) {
    await sleep(5000);
    // fetchNullable: missing PDA -> null; RPC/decode errors surface, not swallowed.
    const w = await program.account.weatherState.fetchNullable(weatherPda, "finalized");
    if (!w) continue;
    lastObserved = w;
    // u32 fields decode as plain numbers — never call .toNumber() on them.
    if (Number(w.fulfilledCount) > 0 && Number(w.pendingSeed) === 0) {
      const receipt = await inspectWeatherReceipt(connection, tx, IDL);
      console.log(JSON.stringify(receipt, null, 2));
      if (!receipt.delivery) {
        console.error("Settlement observed but not certified. Do not resubmit; inspect the finalized history.");
        process.exitCode = 1;
        break;
      }
      console.log(`Authenticated callback: https://explorer.solana.com/tx/${receipt.delivery.signature}?cluster=devnet`);
      fulfilled = true;
      break;
    }
  }
  if (process.exitCode) break;
  if (!fulfilled) {
    console.log(`  still pending (requests=${lastObserved ? Number(lastObserved.requestCount) : "?"})`);
  }
}

console.log(
  "last observed weather state:",
  lastObserved
    ? `requests=${Number(lastObserved.requestCount)} fulfilled=${Number(lastObserved.fulfilledCount)} pending=${Number(lastObserved.pendingSeed)}`
    : "none"
);

if (!fulfilled && !process.exitCode) {
  console.error("No settlement observed within the polling window");
  process.exit(1);
}
