// Prove the deployed Voyage weather loop on devnet:
// create/start an active two-player Voyage, request real MagicBlock weather,
// wait for the authenticated callback, then wrap two rounds so the forecast
// activates and a later settlement logs the oracle-priced rate.
// Usage: node scripts/prove-voyage-weather.mjs --preview|--send-once <payer> <game-id> <seed 1..255>
import anchor from "@coral-xyz/anchor";
import { PublicKey, SystemProgram } from "@solana/web3.js";
import fs from "fs";

const IDL = JSON.parse(
  fs.readFileSync(new URL("../public/idl/pir8_game.json", import.meta.url), "utf8")
);
const PROGRAM_ID = new PublicKey(IDL.address);
const QUEUE = new PublicKey("Cuj97ggrhhidhbu39TijNVqE74xvKJ69gDervRUXAxGh");
const ENTRY_FEE = 100_000_000;
const EXPECTED_SETUP_DEBIT = 227_963_375;
const RATE = { calm: 6, tradeWinds: 8, storm: 2, fog: 4 };

const [mode, payer, id, callerSeed] = process.argv.slice(2);
if ((mode !== "--preview" && mode !== "--send-once") || process.argv.length !== 6 ||
    !/^\d{1,9}$/.test(id) || !/^[1-9]\d{0,2}$/.test(callerSeed) || Number(callerSeed) > 255) {
  throw new Error("Usage: prove-voyage-weather.mjs --preview|--send-once <payer> <game-id> <seed 1..255>");
}

const connection = new anchor.web3.Connection("https://api.devnet.solana.com", "confirmed");
const authority = new PublicKey(payer);
const player2 = anchor.web3.Keypair.generate();
const provider = { connection };
const program = new anchor.Program(IDL, provider);
const gameId = new anchor.BN(id);
const [gamePda] = PublicKey.findProgramAddressSync(
  [Buffer.from("pirate_game"), gameId.toArrayLike(Buffer, "le", 8)],
  PROGRAM_ID
);
const [weatherPda] = PublicKey.findProgramAddressSync(
  [Buffer.from("weather"), gamePda.toBytes()],
  PROGRAM_ID
);

console.log("game:", gamePda.toBase58(), "id", id, "tracker:", weatherPda.toBase58());
console.log("player2:", player2.publicKey.toBase58(), "(ephemeral; secret not printed)");

const createIx = await program.methods
  .createGame(gameId, { voyage: { intercepts: [0, 0, 0, 0], queued: null } })
  .accounts({ game: gamePda, authority, systemProgram: SystemProgram.programId })
  .instruction();
const fundPlayer2Ix = SystemProgram.transfer({
  fromPubkey: authority,
  toPubkey: player2.publicKey,
  lamports: ENTRY_FEE,
});
const join1Ix = await program.methods
  .joinGame()
  .accounts({ game: gamePda, player: authority, systemProgram: SystemProgram.programId })
  .instruction();
const join2Ix = await program.methods
  .joinGame()
  .accounts({ game: gamePda, player: player2.publicKey, systemProgram: SystemProgram.programId })
  .instruction();
const startIx = await program.methods
  .startGame()
  .accounts({ game: gamePda, authority })
  .instruction();
const requestIx = await program.methods
  .requestWeatherRandomness(Number(callerSeed), true)
  .accounts({
    game: gamePda,
    weather: weatherPda,
    authority,
    oracleQueue: QUEUE,
    systemProgram: SystemProgram.programId,
  })
  .instruction();

function loadSigner(expected) {
  const signer = anchor.web3.Keypair.fromSecretKey(
    Uint8Array.from(
      JSON.parse(fs.readFileSync(process.env.WALLET || process.env.HOME + "/.config/solana/id.json", "utf8"))
    )
  );
  if (!signer.publicKey.equals(expected)) throw new Error("Signer does not match the approved public payer");
  return signer;
}

async function buildLegacyTx(instructions) {
  const block = await connection.getLatestBlockhash("confirmed");
  const message = new anchor.web3.TransactionMessage({
    payerKey: authority,
    recentBlockhash: block.blockhash,
    instructions,
  }).compileToLegacyMessage();
  return { block, transaction: new anchor.web3.VersionedTransaction(message), message };
}

async function simulate(tx, sigVerify = false) {
  const { value } = await connection.simulateTransaction(tx, { sigVerify, commitment: "confirmed" });
  if (value.err) {
    throw new Error(`Simulation failed: ${JSON.stringify(value.err)}\n${(value.logs || []).join("\n")}`);
  }
  return value;
}

function assertSetupCost(message, simulation) {
  const expected = new Map([
    [authority.toBase58(), -EXPECTED_SETUP_DEBIT],
    [player2.publicKey.toBase58(), 0],
    [gamePda.toBase58(), 226_697_600],
    [weatherPda.toBase58(), 455_775],
    [QUEUE.toBase58(), 800_000],
  ]);
  const bad = [];
  message.accountKeys.forEach((key, i) => {
    const delta = simulation.postBalances?.[i] - simulation.preBalances?.[i];
    const want = expected.get(key.toBase58()) ?? 0;
    if (delta !== want) bad.push(`${key.toBase58()}: delta=${delta} expected=${want}`);
  });
  if (message.header.numRequiredSignatures !== 2 || simulation.fee !== 10_000 || bad.length) {
    throw new Error(`Unexpected setup simulation cost; not signing. fee=${simulation.fee}\n${bad.join("\n")}`);
  }
  console.log("Unsigned devnet setup simulation passed: 227,963,375 lamports including rent, entries, oracle fee, and network fee.");
}

async function sendApproved(tx, block, signers, label) {
  tx.sign(signers);
  const signature = await connection.sendTransaction(tx, { skipPreflight: false, preflightCommitment: "confirmed" });
  console.log(`${label}: https://explorer.solana.com/tx/${signature}?cluster=devnet`);
  const result = await connection.confirmTransaction({ ...block, signature }, "finalized");
  if (result.value.err) throw new Error(`${label} failed: ${JSON.stringify(result.value.err)}`);
  return signature;
}

async function makeWrapTx() {
  const end1 = await program.methods.endTurn().accounts({ game: gamePda, player: authority }).instruction();
  const end2 = await program.methods.endTurn().accounts({ game: gamePda, player: player2.publicKey }).instruction();
  return buildLegacyTx([end1, end2]);
}

async function rawTx(signature) {
  const response = await fetch("https://api.devnet.solana.com", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "getTransaction",
      params: [signature, { encoding: "json", commitment: "finalized", maxSupportedTransactionVersion: 1 }],
    }),
  }).then((r) => r.json());
  if (response.error) throw new Error(JSON.stringify(response.error));
  return response.result;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const weatherKind = (value) => value && typeof value === "object" ? Object.keys(value)[0] : String(value);
const voyageParts = (game) => game.mode?.voyage || game.mode?.Voyage || null;

const setup = await buildLegacyTx([createIx, fundPlayer2Ix, join1Ix, join2Ix, startIx, requestIx]);
const setupSimulation = await simulate(setup.transaction);
assertSetupCost(setup.message, setupSimulation);
if (mode === "--preview") process.exit(0);

const signer = loadSigner(authority);
const setupSig = await sendApproved(setup.transaction, setup.block, [signer, player2], "voyage setup/request");

let observed = null;
let game = null;
for (let elapsed = 0; elapsed < 150; elapsed += 5) {
  await sleep(5000);
  observed = await program.account.weatherState.fetchNullable(weatherPda, "finalized");
  game = await program.account.pirateGame.fetchNullable(gamePda, "finalized");
  if (observed && Number(observed.pendingSeed) === 0 && Number(observed.fulfilledCount) > 0) break;
}
if (!observed || Number(observed.pendingSeed) !== 0 || Number(observed.fulfilledCount) === 0) {
  throw new Error("Oracle callback did not settle within 150 seconds; not advancing rounds");
}
const queued = voyageParts(game)?.queued;
if (!queued) throw new Error("Callback settled, but no Voyage forecast is queued");
const queuedKind = weatherKind(queued.weatherType);
console.log(`oracle callback fulfilled: queued=${queuedKind} duration=${queued.duration}`);

const wrap1 = await makeWrapTx();
await simulate(wrap1.transaction);
const wrap1Sig = await sendApproved(wrap1.transaction, wrap1.block, [signer, player2], "round 1 wrap");
game = await program.account.pirateGame.fetch(gamePda, "finalized");
const activeKind = weatherKind(game.weatherType);
if (activeKind !== queuedKind || Number(game.weatherDuration) !== Number(queued.duration)) {
  throw new Error(`Forecast did not activate as expected: active=${activeKind}/${game.weatherDuration} queued=${queuedKind}/${queued.duration}`);
}
console.log(`forecast activated after first wrap: ${activeKind} for ${game.weatherDuration} rounds`);

const wrap2 = await makeWrapTx();
await simulate(wrap2.transaction);
const wrap2Sig = await sendApproved(wrap2.transaction, wrap2.block, [signer, player2], "oracle-priced settlement wrap");
const tx2 = await rawTx(wrap2Sig);
const logs = tx2?.meta?.logMessages || [];
const expectedRate = RATE[activeKind];
const settlement = logs.find((line) => line.includes(`game=${id} round=2`) && line.includes(`rate=${expectedRate}`));
if (!settlement) {
  throw new Error(`No round-2 settlement log at expected rate ${expectedRate}:\n${logs.join("\n")}`);
}
console.log("verified oracle-priced settlement log:", settlement);
console.log(JSON.stringify({
  game: gamePda.toBase58(),
  weatherTracker: weatherPda.toBase58(),
  setup: setupSig,
  firstWrap: wrap1Sig,
  oraclePricedWrap: wrap2Sig,
  weather: activeKind,
  rate: expectedRate,
}, null, 2));
