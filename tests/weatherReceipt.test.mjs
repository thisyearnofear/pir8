// Offline fixtures for src/lib/server/weatherReceipt.mjs — injected fake
// web3 objects only, no network, no keys, no signing.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import anchor from "@coral-xyz/anchor";
import { PublicKey } from "@solana/web3.js";
import { inspectWeatherReceipt } from "../src/lib/server/weatherReceipt.mjs";

const idl = JSON.parse(readFileSync("public/idl/pir8_game.json", "utf8"));
const PROGRAM = new PublicKey(idl.address);
const VRF = new PublicKey("Vrf1RNUjXmQGjmQrQLvJHs9SNkvDJEsRVFPkfSQUwGz");
const QUEUE = new PublicKey("Cuj97ggrhhidhbu39TijNVqE74xvKJ69gDervRUXAxGh");
const GAME = new PublicKey("zN7Si6LzgvtyCQ83yQmhEXkNXju3iBNGrmwFxTFD3Hq");
const TRACKER = new PublicKey("BwD4UasHGsGyrreX2DxzusUExecuRb2SeNwrRuWs15bE");
const SEED = 170;
const ARGUMENT = 1; // deliberately different from the seed byte
const REQ_SIG = anchor.utils.bytes.bs58.encode(Buffer.alloc(64, 1));
const DEL_SIG = anchor.utils.bytes.bs58.encode(Buffer.alloc(64, 2));
const REQ_SLOT = 500;
const DEL_SLOT = 510;
const OBSERVED = 520;

const identity = Buffer.from("identity");
const [CALLER] = PublicKey.findProgramAddressSync([identity], PROGRAM);
const [SIGNER] = PublicKey.findProgramAddressSync([identity, PROGRAM.toBuffer()], VRF);
const [DERIVED_TRACKER] = PublicKey.findProgramAddressSync(
  [Buffer.from("weather"), GAME.toBuffer()], PROGRAM);
assert.ok(DERIVED_TRACKER.equals(TRACKER), "fixture tracker must be the real PDA");

const requestIx = idl.instructions.find((i) => i.name === "request_weather_randomness");
const callbackIx = idl.instructions.find((i) => i.name === "callback_weather_randomness");
const weatherDisc = idl.accounts.find((a) => a.name === "WeatherState").discriminator;
const bs58 = anchor.utils.bytes.bs58;
const pk = (n) => new PublicKey(Buffer.concat([Buffer.alloc(30), Buffer.from([0, n])]));

// The scoped RequestRandomness payload the module byte-matches verbatim.
function scopedCallData(priority, argument) {
  return Buffer.concat([
    Buffer.from([priority ? 11 : 10, 0, 0, 0, 0, 0, 0, 0]),
    Buffer.alloc(32, SEED),
    PROGRAM.toBuffer(),
    Buffer.from([8, 0, 0, 0]),
    Buffer.from(callbackIx.discriminator),
    Buffer.from([2, 0, 0, 0]),
    TRACKER.toBuffer(),
    Buffer.from([0, 1]),
    GAME.toBuffer(),
    Buffer.from([0, 1]),
    Buffer.from([1, 0, 0, 0]),
    Buffer.from([argument]),
  ]);
}

function requestTx({
  err = null,
  priority = false,
  trackerAcct = TRACKER,
  queueAcct = QUEUE,
  callerAcct = CALLER,
  vrfCalls = 1,
  argument = ARGUMENT,
} = {}) {
  const keys = [
    pk(1), GAME, trackerAcct, pk(2), queueAcct, pk(3), pk(4), VRF, pk(5),
    PROGRAM, VRF, callerAcct,
  ];
  const data = new Uint8Array([...requestIx.discriminator, SEED, priority ? 1 : 0]);
  const inner = vrfCalls === 0
    ? [{ index: 0, instructions: [] }]
    : [{
        index: 0,
        instructions: [{
          programIdIndex: 10,
          accounts: [0, 11, 4],
          data: bs58.encode(scopedCallData(priority, argument)),
          stackHeight: 2,
        }],
      }];
  return {
    slot: REQ_SLOT,
    transaction: {
      signatures: [REQ_SIG],
      message: {
        getAccountKeys: () => ({ get: (i) => keys[i] }),
        compiledInstructions: [
          { programIdIndex: 9, accountKeyIndexes: [1, 2, 3, 4, 5, 6, 7, 8], data },
        ],
      },
    },
    meta: {
      err,
      loadedAddresses: { writable: [], readonly: [] },
      innerInstructions: inner,
      logMessages: [],
    },
  };
}

function weatherInfo({ pendingByte = 0, requests = 1, settlements = 1 } = {}) {
  const data = Buffer.alloc(49);
  Buffer.from(weatherDisc).copy(data, 0);
  GAME.toBuffer().copy(data, 8);
  data[40] = pendingByte;
  data.writeUInt32LE(requests, 41);
  data.writeUInt32LE(settlements, 45);
  return { owner: PROGRAM, data };
}

// A direct scoped CPI of ProvideRandomness into callback_weather_randomness.
function deliveryTx({
  outcome = "settled",
  weather = "Storm",
  duration = 3,
  argument = ARGUMENT,
  manualOuter = false,
  staleLogs = false,
} = {}) {
  const keys = [pk(6), SIGNER, QUEUE, PROGRAM, TRACKER, GAME, VRF];
  const parentData = Buffer.alloc(168);
  parentData.writeBigUInt64LE(4n, 0);
  const parent = manualOuter
    ? { programIdIndex: 3, accountKeyIndexes: [0, 4, 5], data: new Uint8Array(16) }
    : { programIdIndex: 6, accountKeyIndexes: [0, 1, 0, 2, 3], data: parentData };
  const logs = staleLogs
    ? [`Program ${PROGRAM} invoke [2]`,
       "Program log: Instruction: CallbackWeatherRandomness",
       "Program log: something else entirely",
       `Program ${PROGRAM} success`]
    : [
        "Program log: pre",
        `Program ${PROGRAM} invoke [2]`,
        "Program log: Instruction: CallbackWeatherRandomness",
        `Program log: Weather ${outcome === "settled" ? "settled" : "queued for next round"}: ${weather} for ${duration} ${outcome === "settled" ? "turns" : "rounds"}`,
        `Program ${PROGRAM} success`,
      ];
  return {
    slot: DEL_SLOT,
    transaction: {
      signatures: [DEL_SIG],
      message: {
        getAccountKeys: () => ({ get: (i) => keys[i] }),
        compiledInstructions: [parent],
      },
    },
    meta: {
      err: null,
      loadedAddresses: { writable: [], readonly: [] },
      innerInstructions: [{
        index: 0,
        instructions: [{
          programIdIndex: 3,
          accounts: [1, 4, 5],
          data: bs58.encode(Buffer.concat([
            Buffer.from(callbackIx.discriminator), Buffer.alloc(32, 9), Buffer.from([argument]),
          ])),
          stackHeight: 2,
        }],
      }],
      logMessages: logs,
    },
  };
}

const okHistory = [
  { signature: DEL_SIG, slot: DEL_SLOT, err: null },
  { signature: REQ_SIG, slot: REQ_SLOT, err: null },
];

function fakeRpc({ req = requestTx(), info = weatherInfo(), history = okHistory, del = deliveryTx() } = {}) {
  const bySig = { [REQ_SIG]: req, [DEL_SIG]: del };
  return {
    getTransaction: async (sig) => bySig[sig] ?? null,
    getAccountInfoAndContext: async () => ({ context: { slot: OBSERVED }, value: info }),
    getSignaturesForAddress: async () => history,
  };
}

test("fulfilled: scoped callback logging a settled weather is certified", async () => {
  const receipt = await inspectWeatherReceipt(fakeRpc(), REQ_SIG, idl);
  assert.equal(receipt.status, "fulfilled");
  assert.equal(receipt.delivery.weather, "Storm");
  assert.equal(receipt.delivery.duration, 3);
  assert.equal(receipt.delivery.outcome, "settled");
  assert.equal(receipt.delivery.signature, DEL_SIG);
  assert.equal(receipt.requests, 1);
  assert.equal(receipt.settlements, 1);
});

test("fulfilled: a queued-for-next-round outcome reports its own text", async () => {
  const del = deliveryTx({ outcome: "queued for next round", weather: "Calm", duration: 5 });
  const receipt = await inspectWeatherReceipt(fakeRpc({ del }), REQ_SIG, idl);
  assert.equal(receipt.status, "fulfilled");
  assert.equal(receipt.delivery.outcome, "queued for next round");
  assert.equal(receipt.delivery.weather, "Calm");
  assert.equal(receipt.delivery.duration, 5);
});

test("pending: tracker shows the request byte, no settlement yet", async () => {
  const info = weatherInfo({ pendingByte: ARGUMENT, requests: 1, settlements: 0 });
  const receipt = await inspectWeatherReceipt(fakeRpc({ info, history: [] }), REQ_SIG, idl);
  assert.equal(receipt.status, "pending");
});

test("multiple-requests: legacy retries are never certified as one attempt", async () => {
  const info = weatherInfo({ requests: 2, settlements: 1 });
  const receipt = await inspectWeatherReceipt(fakeRpc({ info }), REQ_SIG, idl);
  assert.equal(receipt.status, "multiple-requests");
});

test("unverified: settlement logs that do not match the callback contract", async () => {
  const receipt = await inspectWeatherReceipt(
    fakeRpc({ del: deliveryTx({ staleLogs: true }) }), REQ_SIG, idl);
  assert.equal(receipt.status, "unverified");
});

test("unverified: a manual debug-settle outer instruction is not a callback", async () => {
  const receipt = await inspectWeatherReceipt(
    fakeRpc({ del: deliveryTx({ manualOuter: true }) }), REQ_SIG, idl);
  assert.equal(receipt.status, "unverified");
});

test("unverified: a callback forwarding the wrong attempt byte", async () => {
  const receipt = await inspectWeatherReceipt(
    fakeRpc({ del: deliveryTx({ argument: 9 }) }), REQ_SIG, idl);
  assert.equal(receipt.status, "unverified");
});

test("unverified: no settlement signature in tracker history", async () => {
  const history = [{ signature: REQ_SIG, slot: REQ_SLOT, err: null }];
  const receipt = await inspectWeatherReceipt(fakeRpc({ history }), REQ_SIG, idl);
  assert.equal(receipt.status, "unverified");
});

test("rejects: scoped VRF call made by a foreign identity PDA", async () => {
  await assert.rejects(
    inspectWeatherReceipt(fakeRpc({ req: requestTx({ callerAcct: pk(7) }) }), REQ_SIG, idl));
});

test("rejects: weather account that is not the derived tracker", async () => {
  await assert.rejects(
    inspectWeatherReceipt(fakeRpc({ req: requestTx({ trackerAcct: pk(8) }) }), REQ_SIG, idl));
});

test("rejects: a request that failed on-chain", async () => {
  await assert.rejects(
    inspectWeatherReceipt(
      fakeRpc({ req: requestTx({ err: { InstructionError: [0, "Custom"] } }) }), REQ_SIG, idl));
});

test("rejects: request with no MagicBlock VRF inner call", async () => {
  await assert.rejects(
    inspectWeatherReceipt(fakeRpc({ req: requestTx({ vrfCalls: 0 }) }), REQ_SIG, idl));
});

test("rejects: request aimed at a different oracle queue", async () => {
  await assert.rejects(
    inspectWeatherReceipt(fakeRpc({ req: requestTx({ queueAcct: pk(9) }) }), REQ_SIG, idl));
});

test("fulfilled: high-priority request whose seed is the attempt byte", async () => {
  const req = requestTx({ priority: true, argument: SEED });
  const del = deliveryTx({ argument: SEED });
  const receipt = await inspectWeatherReceipt(fakeRpc({ req, del }), REQ_SIG, idl);
  assert.equal(receipt.status, "fulfilled");
  assert.equal(receipt.priority, true);
  assert.equal(receipt.delivery.unit, "turns");
});

test("unverified: callback delivered by a foreign scoped identity", async () => {
  const del = deliveryTx();
  del.transaction.message.compiledInstructions[0].accountKeyIndexes[1] = 0;
  const receipt = await inspectWeatherReceipt(fakeRpc({ del }), REQ_SIG, idl);
  assert.equal(receipt.status, "unverified");
});

test("unverified: callback metas that swap in another game", async () => {
  const del = deliveryTx();
  del.meta.innerInstructions[0].instructions[0].accounts[2] = 4;
  const receipt = await inspectWeatherReceipt(fakeRpc({ del }), REQ_SIG, idl);
  assert.equal(receipt.status, "unverified");
});

test("unverified: a failed delivery transaction in tracker history", async () => {
  const history = [
    { ...okHistory[0], err: { InstructionError: [1, { Custom: 1 }] } },
    okHistory[1],
  ];
  const receipt = await inspectWeatherReceipt(fakeRpc({ history }), REQ_SIG, idl);
  assert.equal(receipt.status, "unverified");
});

test("fulfilled: a later failed duplicate cannot taint the certified pair", async () => {
  const history = [
    { signature: "ignored", slot: 519, err: { InstructionError: [1, { Custom: 1 }] } },
    ...okHistory,
  ];
  const receipt = await inspectWeatherReceipt(fakeRpc({ history }), REQ_SIG, idl);
  assert.equal(receipt.status, "fulfilled");
});
