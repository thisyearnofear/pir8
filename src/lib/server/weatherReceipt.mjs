import { utils } from "@coral-xyz/anchor";
import { PublicKey } from "@solana/web3.js";

const PROGRAM = new PublicKey("2TZwkCc8ffz7NGWYF3koXyRm75DHq9VL9kvHxXZu8kLy");
const VRF = new PublicKey("Vrf1RNUjXmQGjmQrQLvJHs9SNkvDJEsRVFPkfSQUwGz");
const QUEUE = new PublicKey("Cuj97ggrhhidhbu39TijNVqE74xvKJ69gDervRUXAxGh");
const identity = Buffer.from("identity");
const [caller] = PublicKey.findProgramAddressSync([identity], PROGRAM);
const [signer] = PublicKey.findProgramAddressSync([identity, PROGRAM.toBuffer()], VRF);
const decode = (text) => Buffer.from(utils.bytes.bs58.decode(text));
const txOptions = { commitment: "finalized", maxSupportedTransactionVersion: 0 };

function transaction(tx, signature) {
  if (!tx?.meta || tx.meta.err || tx.transaction.signatures[0] !== signature) {
    throw new Error("Successful finalized transaction unavailable");
  }
  const message = tx.transaction.message;
  const keys = message.getAccountKeys({ accountKeysFromLookups: tx.meta.loadedAddresses });
  return { keys, instructions: message.compiledInstructions };
}

// SDK 0.18: the request's extra callback byte is the authoritative binding.
// It is a caller seed on the deployed program and an attempt id on Voyage.
function readRequest(tx, signature, idl) {
  const { keys, instructions } = transaction(tx, signature);
  const request = idl.instructions.find((i) => i.name === "request_weather_randomness");
  const callback = idl.instructions.find((i) => i.name === "callback_weather_randomness");
  const matches = instructions.flatMap((ix, index) =>
    keys.get(ix.programIdIndex)?.equals(PROGRAM) && ix.data.length === 10 &&
    Buffer.from(ix.data.subarray(0, 8)).equals(Buffer.from(request.discriminator))
      ? [index] : []);
  if (matches.length !== 1) throw new Error("Expected one PIR8 weather request");
  const ix = instructions[matches[0]];
  const account = (name) => keys.get(ix.accountKeyIndexes[request.accounts.findIndex((a) => a.name === name)]);
  const game = account("game");
  const [tracker] = PublicKey.findProgramAddressSync([Buffer.from("weather"), game.toBuffer()], PROGRAM);
  const group = tx.meta.innerInstructions?.find((g) => g.index === matches[0]);
  const calls = group?.instructions.filter((i) => keys.get(i.programIdIndex)?.equals(VRF));
  if (!tracker.equals(account("weather")) || !QUEUE.equals(account("oracle_queue")) ||
      !VRF.equals(account("vrf_program")) || calls?.length !== 1) {
    throw new Error("Unexpected tracker, base queue or VRF invocation");
  }
  const [call] = calls;
  const data = decode(call.data);
  const seed = ix.data[8];
  // Borsh: scoped opcode, caller seed, program, discriminator, two writable
  // non-signer metas in callback order, then exactly one forwarded byte.
  const expected = Buffer.concat([
    Buffer.from([ix.data[9] ? 11 : 10, 0, 0, 0, 0, 0, 0, 0]), Buffer.alloc(32, seed),
    PROGRAM.toBuffer(), Buffer.from([8, 0, 0, 0]), Buffer.from(callback.discriminator),
    Buffer.from([2, 0, 0, 0]), tracker.toBuffer(), Buffer.from([0, 1]),
    game.toBuffer(), Buffer.from([0, 1]), Buffer.from([1, 0, 0, 0]),
  ]);
  if (call.stackHeight !== 2 || !caller.equals(keys.get(call.accounts[1])) ||
      !QUEUE.equals(keys.get(call.accounts[2])) || !seed || data.length !== expected.length + 1 ||
      !data.subarray(0, -1).equals(expected) || !data.at(-1)) {
    throw new Error("Scoped MagicBlock request does not match the PIR8 callback");
  }
  return { game, tracker, seed, argument: data.at(-1), callback, priority: !!ix.data[9] };
}

function readDelivery(tx, signature, request) {
  const { keys, instructions } = transaction(tx, signature);
  const { tracker, game, callback, argument } = request;
  // Only accept a direct scoped PIR8 CPI of the base queue's ProvideRandomness.
  // Do not borrow settlement text from another instruction in the transaction.
  const calls = tx.meta.innerInstructions?.flatMap(({ index, instructions: inner }) =>
    inner.filter((i) => PROGRAM.equals(keys.get(i.programIdIndex))).map((i) => ({ index, i })));
  if (calls?.length !== 1 || instructions.some((i) => PROGRAM.equals(keys.get(i.programIdIndex)))) return null;
  const [{ index, i }] = calls;
  const parent = instructions[index];
  const data = decode(i.data);
  if (!VRF.equals(keys.get(parent.programIdIndex)) || parent.data.length !== 168 ||
      Buffer.from(parent.data).readBigUInt64LE(0) !== 4n ||
      !signer.equals(keys.get(parent.accountKeyIndexes[1])) ||
      !QUEUE.equals(keys.get(parent.accountKeyIndexes[3])) ||
      !PROGRAM.equals(keys.get(parent.accountKeyIndexes[4])) ||
      i.stackHeight !== 2 || i.accounts.length !== 3 ||
      ![signer, tracker, game].every((key, n) => key.equals(keys.get(i.accounts[n]))) ||
      data.length !== 41 || !data.subarray(0, 8).equals(Buffer.from(callback.discriminator)) ||
      data[40] !== argument) return null;

  const logs = tx.meta.logMessages ?? [];
  const start = logs.indexOf(`Program ${PROGRAM} invoke [2]`);
  if (start < 0 || logs[start + 1] !== "Program log: Instruction: CallbackWeatherRandomness") return null;
  const result = /^Program log: Weather (settled|queued for next round): (Calm|TradeWinds|Storm|Fog) for ([2-5]) (turns|rounds)$/.exec(logs[start + 2]);
  const end = logs.findIndex((line, n) => n > start && /^Program \S+ (invoke|success|failed)/.test(line));
  if (!result || logs[end] !== `Program ${PROGRAM} success`) return null;
  return { signature, slot: tx.slot, outcome: result[1], weather: result[2], duration: Number(result[3]), unit: result[4] };
}

/** Read-only, deliberately conservative: never infer delivery from a counter.
 * Legacy seeds can repeat across retries, so certify single-request games only. */
export async function inspectWeatherReceipt(rpc, signature, idl) {
  if (idl.address !== PROGRAM.toBase58() || !/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(signature) ||
      decode(signature).length !== 64) throw new Error("Invalid PIR8 program or request signature");
  const tx = await rpc.getTransaction(signature, txOptions);
  const request = readRequest(tx, signature, idl);
  const { game, tracker, seed, argument, priority } = request;
  const { context, value: info } = await rpc.getAccountInfoAndContext(tracker, {
    commitment: "finalized", minContextSlot: tx.slot,
  });
  const disc = idl.accounts.find((a) => a.name === "WeatherState").discriminator;
  if (!info?.owner.equals(PROGRAM) || info.data.length !== 49 ||
      !info.data.subarray(0, 8).equals(Buffer.from(disc)) ||
      !info.data.subarray(8, 40).equals(game.toBuffer())) throw new Error("Invalid WeatherState");
  const receipt = {
    signature, slot: tx.slot, observedSlot: context.slot, game: game.toBase58(), tracker: tracker.toBase58(),
    seed, argument, priority, requests: info.data.readUInt32LE(41),
    settlements: info.data.readUInt32LE(45), pending: info.data[40] !== 0,
  };
  if (receipt.requests !== 1) return { ...receipt, status: "multiple-requests" };
  if (receipt.pending && info.data[40] === argument && !receipt.settlements) {
    return { ...receipt, status: "pending" };
  }
  const unverified = { ...receipt, status: "unverified" };
  if (receipt.pending || receipt.settlements !== 1) return unverified;
  const history = await rpc.getSignaturesForAddress(tracker, {
    minContextSlot: context.slot, limit: 12,
  }, "finalized");
  const successful = history.filter((row) => !row.err);
  if (successful.length !== 2 || successful[1].signature !== signature ||
      successful[0].slot < tx.slot || successful[0].slot > context.slot) return unverified;
  const candidate = successful[0];
  const deliveryTx = await rpc.getTransaction(candidate.signature, txOptions);
  if (deliveryTx?.slot !== candidate.slot) return unverified;
  const delivery = readDelivery(deliveryTx, candidate.signature, request);
  return delivery ? { ...receipt, status: "fulfilled", delivery } : unverified;
}
