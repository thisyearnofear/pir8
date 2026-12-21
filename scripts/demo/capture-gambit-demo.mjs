/**
 * Captain's Gambit demo capture — a deliberately paced recording for the
 * submission video. Deterministic: the encounter loads through the seeded
 * challenge link (`/?voyage=gambit&seed=1`) and plays a scripted greedy
 * policy — sloop salvages then captures, frigate broadsides then intercepts —
 * which honestly wins 46–24 against Reef's sealed policy at that seed
 * (verified by simulation). Nothing is staged or mocked: every click is a
 * real order in the production build.
 *
 *   node scripts/demo/capture-gambit-demo.mjs http://localhost:3224 /tmp/demo
 *
 * Produces demo.webm plus labelled stills of each beat.
 */
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";

const base = process.argv[2] ?? "http://localhost:3224";
const outdir = process.argv[3] ?? "/tmp/demo";
fs.rmSync(outdir, { recursive: true, force: true });
fs.mkdirSync(outdir, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a);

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

// Order buttons scoped to the orders console — an unscoped selector also
// matches zero-size utility buttons inside the closed logbook dialog.
const ORDER = ".voyage-orders .voyage-choices button.voyage-order";

// Chips toggle selection and the first living ship is auto-selected each
// round — never blind-click a chip or you deselect it.
async function ensureChipSelected(chipName) {
  const chip = page.locator(".gambit-chip", { hasText: chipName });
  if (!(await chip.count())) return false;
  if ((await chip.getAttribute("aria-pressed")) !== "true") {
    await chip.click();
    await sleep(450);
  }
  return true;
}

// Pick one order button for the currently selected ship by label preference,
// mirroring the simulated greedy policy. Returns the label clicked.
async function sealByPreference(preferences) {
  for (const pref of preferences) {
    const btn = page.locator(`${ORDER}:not(.voyage-order-strong)`, { hasText: pref }).first();
    if (await btn.count()) {
      const label = (await btn.textContent())?.trim() ?? pref;
      await btn.hover();
      await sleep(500);
      await btn.click();
      await sleep(500);
      log(`sealed: ${label.slice(0, 60)}`);
      return label;
    }
  }
  log(`no order matched ${preferences.join(" / ")} — ship left unsealed`);
  return null;
}

async function confirmAndWait(round) {
  const confirm = page.getByRole("button", { name: /confirm orders/i });
  if (!(await confirm.isEnabled().catch(() => false))) {
    log(`confirm not enabled for round ${round}`);
    return false;
  }
  await confirm.click();
  log(`confirmed round ${round}`);
  await sleep(2400); // ships glide, broadsides fire in closeup
  try {
    await page.waitForFunction(
      (expected) => {
        const t = document.querySelector(".voyage-round")?.textContent ?? "";
        const m = t.match(/R(\d+)\//);
        return m && Number(m[1]) >= expected;
      },
      round + 1,
      { timeout: 12000 },
    );
  } catch {
    // The final round completes the match instead of advancing the counter.
    log("counter did not advance — expecting the verdict");
  }
  return true;
}

// The scripted greedy policy per ship, by button-label preference.
const SLOOP_POLICY = ["Salvage the wreck", "Capture the", "Hold position"];
const FRIGATE_POLICY = ["Broadside the enemy", "Intercept", "Hold position"];

async function planRound() {
  await ensureChipSelected("Sloop");
  await sealByPreference(SLOOP_POLICY);
  await ensureChipSelected("Frigate");
  await sealByPreference(FRIGATE_POLICY);
}

// ---- 1. The harbor -------------------------------------------------------
await page.goto(base + "/", { waitUntil: "networkidle" });
await sleep(4500);
beat("harbor");
await shot("01-harbor");
log("beat 01 harbor");

// ---- 2. Set sail — the deterministic seeded deal --------------------------
// The harbor button deals a random seed; the demo needs the verified seeded
// choreography, so navigate the challenge link instead. Same encounter,
// same interface — the seed only pins which deal the rival dice mirror.
await page.goto(base + "/?voyage=gambit&seed=1", { waitUntil: "networkidle" });
await page.waitForSelector(".voyage-orders", { state: "visible" });
await sleep(3200);
beat("round-1-planning");
await shot("02-round1-console");
log("beat 02 round-1 console");

// ---- 3-4. Round 1 at demo pace -------------------------------------------
await ensureChipSelected("Sloop");
await sleep(600);
await sealByPreference(SLOOP_POLICY);
await sleep(900);
beat("sloop-sealed");
await shot("03-sloop-order-sealed");

await ensureChipSelected("Frigate");
await sleep(1000);
await sealByPreference(FRIGATE_POLICY);
await sleep(800);
beat("both-sealed");
await shot("04-both-sealed");

await confirmAndWait(1);
beat("round-1-reveal");
await shot("05-round1-resolution");
await sleep(2600);

// ---- 5. The storm ---------------------------------------------------------
beat("storm");
await shot("06-storm-round2");
await sleep(1400);

// ---- 6-8. Rounds 2-5 at a brisker pace ------------------------------------
for (let round = 2; round <= 5; round++) {
  const confirm = page.getByRole("button", { name: /confirm orders/i });
  if (!(await confirm.count())) break; // verdict already up
  await planRound();
  await confirmAndWait(round);
  if (round === 5) await sleep(3200);
}

// ---- 9. The verdict -------------------------------------------------------
beat("verdict");
await shot("07-victory");
await sleep(2600);

// ---- 10. The proof round-trip ---------------------------------------------
await page.goto(base + "/proof", { waitUntil: "networkidle" });
await sleep(3000);
beat("proof");
await shot("08-proof");
const sailLink = page.getByRole("link", { name: /sail this forecast/i });
if (await sailLink.count()) {
  await sailLink.click();
  await sleep(3600);
  beat("sail-the-forecast");
  await shot("09-recorded-forecast");
}
await sleep(1600);

await context.close();
await browser.close();

fs.writeFileSync(path.join(outdir, "beats.json"), JSON.stringify(beats, null, 2));
log("demo capture complete:", outdir);
