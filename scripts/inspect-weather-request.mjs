// Read-only devnet receipt. No signer, wallet file, or transaction submission.
import { readFileSync } from "node:fs";
import { Connection } from "@solana/web3.js";
import { inspectWeatherReceipt } from "../src/lib/server/weatherReceipt.mjs";

const idl = JSON.parse(readFileSync(new URL("../public/idl/pir8_game.json", import.meta.url), "utf8"));
const rpc = new Connection("https://api.devnet.solana.com", "finalized");
const signature = process.argv[2];
if (!signature) {
  console.error("Usage: node scripts/inspect-weather-request.mjs <devnet-request-signature>");
  process.exit(2);
}

try {
  const receipt = await inspectWeatherReceipt(rpc, signature, idl);
  console.log(JSON.stringify(receipt, null, 2));
  console.log(`https://explorer.solana.com/tx/${signature}?cluster=devnet`);
  console.log(`https://explorer.solana.com/address/${receipt.tracker}?cluster=devnet`);
  if (receipt.delivery) {
    console.log(`Authenticated callback: https://explorer.solana.com/tx/${receipt.delivery.signature}?cluster=devnet`);
  } else {
    console.log("No authenticated callback certified. Tracker counts include manual settlements.");
    if (process.argv.includes("--require-callback")) process.exitCode = 1;
  }
} catch (error) {
  console.error("Unable to inspect request:", error.message);
  process.exitCode = 2;
}
