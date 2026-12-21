/**
 * Captain's Gambit demo capture — a deliberately paced recording for the
 * submission video. Unlike the QA harness this script lingers on each beat:
 * harbor, planning, the paired reveal, the storm, the verdict, and the
 * proof round-trip. Run against a production server:
 *
 *   node scripts/demo/capture-gambit-demo.mjs http://localhost:3223 outdir
 *
 * Produces outdir/demo.webm plus labelled stills of each beat.
 */
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";

const base = process.argv[2] ?? "http://localhost:3223";
const outdir = process.argv[3] ?? "/tmp/pir8-demo";
fs.mkdirSync(outdir, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 1600, height: 900 },
  recordVideo: { dir: outdir, size: { width: 1600, height: 900 } },
});
const page = await context.newPage();
page.setDefaultTimeout(15000);

const shot = async (name) =>
  page.screenshot({ path: path.join(outdir, `${name}.png`) });

const beats = [];
const beat = (name) => beats.push({ name, t: Date.now() });

// ---- 1. The harbor -------------------------------------------------------
await page.goto(base + "/", { waitUntil: "networkidle" });
await sleep(4500); // let the sea settle, gulls pass
beat("harbor");
await shot("01-harbor");

// ---- 2. Set sail ---------------------------------------------------------
await page.getByRole("button", { name: /set sail/i }).first().click();
await page.waitForSelector(".voyage-orders", { state: "visible" });
await sleep(3200); // staged intro camera settles on the chart
beat("round-1-planning");
await shot("02-round1-console");

// Helper: center-click a chart cell by coordinate inside the map grid.
async function tapCell(coordinate) {
  const cell = page.locator(`[data-coordinate="${coordinate}"]`).first();
  if (await cell.count()) {
    await cell.click();
    return true;
  }
  return false;
}

// ---- 3. Plan round 1: sloop captures by chart tap, frigate by console ----
// The sloop is auto-selected; its capture markers are already on the chart.
// Read the first valid capture/salvage target straight from the console's
// order buttons to stay honest about what the game actually offers.
const sloopOrder = page.locator(".voyage-order:not(.voyage-order-strong)").first();
await sloopOrder.hover();
await sleep(900);
await sloopOrder.click();
await sleep(1200);
beat("sloop-sealed");
await shot("03-sloop-order-sealed");

// Frigate: switch chip, pick its first available order.
await page.locator(".gambit-chip", { hasText: "Frigate" }).click();
await sleep(1100);
const frigateOrder = page.locator(".voyage-order:not(.voyage-order-strong)").first();
await frigateOrder.hover();
await sleep(700);
await frigateOrder.click();
await sleep(900);
await shot("04-both-sealed");

// ---- 4. The reveal -------------------------------------------------------
await page.getByRole("button", { name: /confirm orders/i }).click();
await sleep(2500); // ships glide, broadsides fire
beat("round-1-reveal");
await shot("05-round1-resolution");
await sleep(3500); // receipt lands, console returns for round 2

// ---- 5. The storm --------------------------------------------------------
// Round 2 of the scripted forecast is the storm transition.
beat("storm");
await shot("06-storm-round2");
await sleep(1500);

// ---- 6. Play rounds 2-4 briskly ------------------------------------------
for (let round = 2; round <= 4; round++) {
  for (const chipName of ["Sloop", "Frigate"]) {
    const chip = page.locator(".gambit-chip", { hasText: chipName });
    if (!(await chip.count())) continue;
    await chip.click();
    await sleep(450);
    const order = page.locator(".voyage-order:not(.voyage-order-strong):not([disabled])").first();
    if (await order.count()) await order.click();
    await sleep(350);
  }
  const confirm = page.getByRole("button", { name: /confirm orders/i });
  if (!(await confirm.isEnabled().catch(() => false))) break;
  await confirm.click();
  await sleep(2600);
}

// ---- 7. Final round and the verdict --------------------------------------
for (const chipName of ["Sloop", "Frigate"]) {
  const chip = page.locator(".gambit-chip", { hasText: chipName });
  if (!(await chip.count())) continue;
  await chip.click();
  await sleep(450);
  const order = page.locator(".voyage-order:not(.voyage-order-strong):not([disabled])").first();
  if (await order.count()) await order.click();
  await sleep(350);
}
const finalConfirm = page.getByRole("button", { name: /confirm orders/i });
if (await finalConfirm.isEnabled().catch(() => false)) {
  await finalConfirm.click();
}
await sleep(4500);
beat("verdict");
await shot("07-victory");
await sleep(2500);

// ---- 8. The proof round-trip ----------------------------------------------
await page.goto(base + "/proof", { waitUntil: "networkidle" });
await sleep(3000);
beat("proof");
await shot("08-proof");
const sailLink = page.getByRole("link", { name: /sail this forecast/i });
if (await sailLink.count()) {
  await sailLink.click();
  await sleep(3500);
  beat("sail-the-forecast");
  await shot("09-recorded-forecast");
}
await sleep(1500);

await context.close(); // flushes the video
await browser.close();

fs.writeFileSync(
  path.join(outdir, "beats.json"),
  JSON.stringify(beats, null, 2),
);
console.log("demo capture complete:", outdir);
