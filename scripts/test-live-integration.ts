/**
 * End-to-end test of the live game-client ER integration path, using the
 * exact production modules: ErMatchSession (browser), sealReefOrders /
 * fundPlayerKey (reef-signer service), orderBlobCodec, and the gambit engine.
 * If this passes, everything except the UI wiring is proven on devnet.
 *
 * Run: HOUSE_SECRET_KEY=... REEF_SECRET_KEY=... pnpm tsx scripts/test-live-integration.ts
 */
import { Keypair } from "@solana/web3.js";
import { BN } from "@coral-xyz/anchor";
import * as fs from "fs";
import { ErMatchSession } from "../src/lib/erMatchSession";
import { fundPlayerKey, sealReefOrders } from "../src/lib/server/erReefSigner";
import { encodeOrderBlob, decodeOrderBlob } from "../src/lib/orderBlobCodec";
import {
  startGambit,
  resolveGambitRound,
  reefPlan,
  gambitOrderOptions,
  GAMBIT_TIDE,
  GAMBIT_REEF,
} from "../src/lib/captainsGambit";
import type { GameState } from "../src/types/game";
import type { GambitOrder } from "../src/lib/captainsGambit";

// tsx runs in node — relative /api fetches have no origin. Route them
// through the same server modules the Netlify functions wrap; the boundary
// being tested (instruction shapes, chain behavior, codec) is identical.
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: never, init?: { body?: string }) => {
  const url = String(input);
  if (url.includes("/api/gambit-er/fund")) {
    const body = JSON.parse(init?.body ?? "{}");
    const result = await fundPlayerKey(body.playerPubkey);
    return new Response(JSON.stringify(result), { status: result.error ? 502 : 200 }) as never;
  }
  if (url.includes("/api/gambit-er/reef-seal")) {
    const body = JSON.parse(init?.body ?? "{}");
    const result = await sealReefOrders({
      sessionId: body.sessionId,
      playerPubkey: body.playerPubkey,
      round: body.round,
      stateSnapshot: body.stateSnapshot,
    });
    return new Response(JSON.stringify(result), { status: result.sealed ? 200 : 502 }) as never;
  }
  return realFetch(input, init as never);
}) as never;

function shipIds(state: GameState, captain: string) {
  const player = state.players.find((p) => p.publicKey === captain);
  return {
    sloop: player?.ships.find((s) => s.type === "sloop" && s.health > 0)?.id,
    frigate: player?.ships.find((s) => s.type === "frigate" && s.health > 0)?.id,
  };
}

function pickPlayerOrders(state: GameState): GambitOrder[] {
  // Choose the first valid option for each living tide ship — the same menu
  // the UI offers — so orders exercise real validity rules.
  const tide = state.players.find((p) => p.publicKey === GAMBIT_TIDE);
  if (!tide) return [];
  const orders: GambitOrder[] = [];
  const allOptions = gambitOrderOptions(state, GAMBIT_TIDE);
  for (const ship of tide.ships.filter((s) => s.health > 0)) {
    const menu = allOptions.find((m) => m.shipId === ship.id);
    const option = menu?.orders.find((o) => o.valid && o.kind !== "hold") ?? menu?.orders.find((o) => o.valid);
    if (!option) continue;
    orders.push({
      shipId: ship.id,
      kind: option.kind,
      coordinate: option.coordinate,
      targetShipId: option.targetShipId,
    });
  }
  return orders;
}

async function main() {
  const reefKey = JSON.parse(fs.readFileSync("scripts/match-session/.keys/reef.json", "utf8"));
  const reefKp = Keypair.fromSecretKey(Uint8Array.from(reefKey));
  process.env.REEF_SECRET_KEY = JSON.stringify(reefKey);
  process.env.HOUSE_SECRET_KEY = fs.readFileSync("scripts/match-session/.keys/house.json", "utf8").trim();

  const player = Keypair.generate();
  console.log("[1] funding fresh player key via service logic…");
  const fund = await fundPlayerKey(player.publicKey.toBase58());
  console.log("   fund:", JSON.stringify(fund));
  if (fund.error) throw new Error("funding failed");

  console.log("[2] begin() — create + delegate + permissions…");
  const session = new ErMatchSession(player, reefKp.publicKey, new BN(Date.now()));
  const ok = await session.begin();
  console.log("   begin:", ok);
  if (!ok) throw new Error("session begin failed");

  let state = startGambit({ forecast: "scripted", seed: 1 });
  let failures = 0;

  for (let round = 1; round <= 5 && state.gameStatus === "active"; round++) {
    console.log(`\n[round ${round}] state.turnNumber=${state.turnNumber}`);

    // Server seals reef first (the background-seal path)
    const sealStart = Date.now();
    const reefResult = await sealReefOrders({
      sessionId: session.sessionId.toString(),
      playerPubkey: player.publicKey.toBase58(),
      round: state.turnNumber,
      stateSnapshot: state,
    });
    console.log(`   reef sealed: ${reefResult.sealed} ${reefResult.error ?? ""} (${Date.now() - sealStart}ms)`);
    if (!reefResult.sealed) throw new Error("reef seal failed: " + reefResult.error);

    // Browser seals player orders
    const playerOrders = pickPlayerOrders(state);
    const tideShips = shipIds(state, GAMBIT_TIDE);
    const reefShips = shipIds(state, GAMBIT_REEF);
    const blob = encodeOrderBlob(state.turnNumber, playerOrders, tideShips, reefShips);
    const t0 = Date.now();
    await session.sealPlayerOrders(blob);
    console.log(`   player sealed (${Date.now() - t0}ms)`);

    await session.reveal();
    console.log("   revealed");

    const sessionState = await session.readSession();
    const entry = sessionState?.transcript?.[state.turnNumber - 1];
    if (!entry) throw new Error("transcript missing round " + state.turnNumber);
    const tideFromChain = decodeOrderBlob(entry.player, tideShips, reefShips).orders;
    const reefFromChain = decodeOrderBlob(entry.reef, reefShips, tideShips).orders;

    // Verify the roundtrip: chain-decoded tide orders match what we sealed
    const sealed = JSON.stringify(playerOrders.map((o) => [o.shipId, o.kind, o.coordinate, o.targetShipId]));
    const chain = JSON.stringify(tideFromChain.map((o) => [o.shipId, o.kind, o.coordinate, o.targetShipId]));
    const roundtripOk = sealed === chain;
    console.log(`   player roundtrip: ${roundtripOk ? "MATCH" : "MISMATCH"}`);
    if (!roundtripOk) {
      failures++;
      console.log("     sealed:", sealed);
      console.log("     chain :", chain);
    }

    // Verify reef chain orders match the deterministic policy — the service
    // computes the same plan, so they must be identical
    const expectedReef = reefPlan(state);
    const reefMatch =
      JSON.stringify(expectedReef.map((o) => [o.shipId, o.kind, o.coordinate, o.targetShipId]).sort()) ===
      JSON.stringify(reefFromChain.map((o) => [o.shipId, o.kind, o.coordinate, o.targetShipId]).sort());
    console.log(`   reef chain-vs-policy: ${reefMatch ? "MATCH" : "MISMATCH"}`);
    if (!reefMatch) failures++;

    // Resolve exactly as the store does
    state = resolveGambitRound(state, tideFromChain, reefFromChain);
    await session.nextRound();
    console.log(`   resolved + advanced; gameStatus=${state.gameStatus}`);
  }

  if (state.gameStatus === "completed") {
    console.log("\n[finalize] committing receipt…");
    const tx = await session.finalize();
    console.log("   finalize tx:", tx.slice(0, 32));
    console.log("   receipt:", session.explorerUrl());
  }

  console.log(failures === 0 ? "\n✓ LIVE INTEGRATION TEST PASSED" : `\n✗ ${failures} check(s) failed`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error("FATAL:", e.message ?? e);
  process.exit(1);
});
