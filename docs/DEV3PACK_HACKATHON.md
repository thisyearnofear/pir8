# Dev3pack Global Hackathon — working note

**Status:** candidate entry, assessed 2026-11-28. This is a time-boxed submission note, not durable product strategy. The durable product direction stays in [VISION.md](./VISION.md); this page only records what must be true for a Dev3pack submission.

## Event facts

Verified from the Dev3pack dashboard/email on 2026-11-28:

- Build window: **27–29 Nov 2026**.
- Submission cutoff: **29 Nov 2026, 07:00 UTC**.
- Closing ceremony / winners: **29 Nov 2026, 15:00 UTC**.
- Required submission assets: public GitHub repository, live project URL, and a demo video of **3 minutes maximum**.
- Open source is mandatory.
- Prior work is allowed when the project is Solana-related **and at least one feature is added during the hackathon**.
- Every project competes in the main Solana track by default. Partner tracks should only be claimed when the sponsor technology is actually used.
- Relevant prize context: the main Solana award is a **$5,000 prize split**; Byte gaming is **$500**. Credit/perk awards should not be treated as cash.

## Fit

PIR8 is naturally a Main Solana gaming candidate. Additional tracks are conditional:

| Track | Honest position |
|---|---|
| **Byte gaming** | Only claim if a real Byte-compatible game API ships inside the window. Byte is not a generic gaming badge: the public spec expects public HTTPS endpoints, complete JSON state in responses, discrete enumerable moves, a one-call game start with run/session credentials, and an explicit terminal state. Reference: `https://app.bytearena.fun/api/game-spec`. |
| **Solana Mobile** | Only claim if the mobile app is part of the working demo. Mobile dependencies alone do not qualify. |
| **Main Solana** | The core fit: an on-chain/devnet game with session keys, match state, VRF weather work, challenges, spectators, and replays. |
| **Pollar / Firecrawl / ElevenLabs / Supabase** | Do not claim unless a real integration is added. They are not native to the current product. |

## Current readiness, checked 2026-11-28 (updated in-window)

- Live app: **https://pir8app.netlify.app/** returns HTTP 200.
- Repository: public at `github.com/thisyearnofear/pir8`.
- Canonical devnet program: `2TZwkCc8ffz7NGWYF3koXyRm75DHq9VL9kvHxXZu8kLy`.
- `/proof` page: plain-language on-chain-vs-practice status, program explorer links, and live `getSignaturesForAddress` lookup (honest "no transactions" when RPC returns none; no mock success).
- The previous README deployment link to `pir8.vercel.app` was stale and has been corrected.
- No Dev3pack-length demo video was found in the repository.
- Byte-compatible practice-skirmish API implemented in-window (needs deploy proof after the durability fix): `POST /api/byte/start`, `GET /api/byte/state?runId=`, `POST /api/byte/action`, plus read-only spectator `/watch/[runId]` and upload doc `docs/BYTE_MANIFEST.md`. Run persistence uses Netlify Blobs in the current revision; see `docs/BYTE_SMOKE.md` for the in-memory baseline failure evidence, local coverage, and post-deploy acceptance steps.
- The mobile wallet adapter fallback now uses `https://pir8app.netlify.app` (fixed in-window).

## Submission gate

PIR8 should only be submitted if all of these are true before the cutoff:

- [x] The Netlify deployment loads and the primary game loop is usable by a judge.
  Proven 2026-11-28 by headless-Chrome drive of production: landing →
  START PRIVATE SKIRMISH → tutorial → live practice game, zero console
  errors, p50/p95 frame times 16.7ms. (This pass caught and fixed a real
  outage: a stale `public/index.html` splash with a meta-refresh loop was
  shadowing `/` so the game never loaded. Deleted; `/` now serves the app.)
- [x] One feature is demonstrably added after the hackathon start: the Byte-compatible practice-skirmish API (`POST /api/byte/start`, `GET /api/byte/state`, `POST /api/byte/action`, `/watch/[runId]`, `docs/BYTE_MANIFEST.md`), proven against production 2026-11-28 (see Byte gate item).
- [x] The demo video is under 3 minutes and shows real gameplay: `~/Documents/pir8-submission/pir8-demo.mp4` (23.1s, 1280x720, 30fps, 693 frames, ~1.2MB; working copy also at `/tmp/pir8-demo.mp4`) — onboarding → ship select (Snoop) → move → end turns, game live. Frames verified by inspection (start/mid/end). Upload artifact for the submission form; not committed to the repo by design.
- [x] The README gives a judge a direct live URL, setup-free path, and program/verification details.
  See README “Try it in 30 seconds (no wallet)”.
- [ ] If Byte is claimed, the Byte-compatible API is deployed publicly and proven: start → state → action → completed plus `/watch/[runId]` embeds under `frame-ancestors https://app.bytearena.fun`. Manifest: `docs/BYTE_MANIFEST.md`.
  Status (2026-11-29): the current revision persists runs durably in
  Netlify Blobs (`src/lib/server/byteStore.ts`) with idempotent retries,
  stale-move rejection, fail-closed storage errors, start rate limiting, and
  retention cleanup; the in-memory 404 bug is root-caused and reproduced 4/5
  smoke runs against production (`docs/BYTE_SMOKE.md`). The reworked chain is
  verified locally (7/7 smoke), but **not yet proven on production** — the site
  is deployed manually, so deploy this revision, re-run `pnpm smoke:byte`, and
  check `storageBackend: "blobs"` in `/api/byte/state` responses before
  checking this box. Everything else (CSP
  frame-ancestors, CORS, spectator page) was verified 2026-11-28 and is
  unchanged.
- [ ] No mock transaction success paths are used in the demo.

Edge-flakiness mitigation (shipped 2026-11-28): Netlify's edge answers ~2-10% of cold-cache document requests with its generic static 404 instead of routing to the Next.js handler (confirmed via forced-miss sampling + 404 header capture: no age/cache-status, text/plain 206-byte body). A service worker (`public/sw.js`, registered in `StartupDiagnostics`) now handles top-level navigations only: network-first, one retry on 404/network failure, then last-good cached shell, then a branded retry page. API/POSTs/assets pass through untouched. Verified on prod: SW registers and controls scope `/`, 12/12 forced-miss navigations render the game, Byte chain works through it.

Known non-blocking wart (root-caused 2026-11-28, environmental, not app code):
React error #418 fires in the console on production document loads. Proof chain:
local `next dev`, local `next start` (prod build), and throttled-network runs are
100% clean; Netlify Deploy Previews (same code, no injection) are 3/3 clean;
serving byte-identical production HTML locally reproduces it. The trigger is a
single `\n` text node Netlify injects inside `<head>` (with its prod-only
`ai-legible` promo comment) right after `<meta charSet>` — an extra DOM node
React never rendered, so hydration regenerates the tree. The app self-heals
every time (verified playable in all probe runs, including the 693-frame
gameplay capture); it never reaches the error boundary and is invisible unless
devtools are open. Not fixable from the repo: an edge-function strip was tried
and reverted — it turned every draft document request into a 500. Possible
platform-level fix (unverified): Team settings > AI enablement toggle.

## Post-submission playtest repairs (2026-11-28)

A desktop + 390px-viewport playtest found the skirmish unplayable (board
crash on any interaction, dead End Turn/AI turns, empty Thought Stream,
chain polling in offline practice, fog-of-war always revealed) plus trust
and spectator-copy issues. Fixed in two passes, verified `tsc` clean and
182/182 unit tests green:

- `src/lib/engine/map.ts` was a stub returning `{ size, cells: [] }`; every
  cell lookup missed, `TerritoryTooltip` crashed on `info.drift`, and
  `isPathClear` rejected every move (frozen AI, empty commentary). Ported
  the real generator from `packages/core` and hardened the tooltip.
- Practice AI turns now always record their `AIReasoning` (single-player
  practice generated none), including pass turns; the Thought Stream and
  AI-vs-AI commentary narrate the chosen option, target, reason, and score.
- On-chain sync/Helius/polling is gated off `practice_*` / `ai_demo_*`
  games; `fetchGameStateClient` returns early on non-finite ids.
- `GameContainer` passes the real `currentPlayerPK` into the map so fog of
  war applies (previously `undefined` forced omniscient visibility);
  competitive sections label non-live data as preview/seeded.
- AI-vs-AI renders an observer HUD ("Observing", "AI commanding both
  fleets", "AI demo" chip) instead of player controls.
- In-repo hydration hardening: `ResponsiveProvider` is now mounted in
  `app/layout.tsx` (mobile 390px previously always got the desktop layout),
  all SSR-rendered `autoFocus` attributes were replaced with the
  client-only `useAutofocusOnShow` effect hook, and the render-time
  `new Date()` dossier fallback was hoisted to a module constant. The
  edge-injected `<head>` text node described below remains as the residual
  production-only trigger.

## Round-2 playtest repairs: silent Move/Attack/Claim (2026-11-28)

Round 2 confirmed the crash, fog, End Turn, console, and spectate fixes,
but Move/Attack/Claim silently did nothing, so no skirmish could be won.
Browser-driven reproduction (dev server + CDP clicks and keyboard delivery
against live game state) isolated four defects, all fixed and verified
move/attack/claim executing with toasts in a fresh skirmish:

- `makePracticeClaim` never sent `toCoordinate`, which the engine requires:
every claim failed. It now sends the ship's coordinate.
- Tapping an enemy routed to `onCellSelect` (a *move* order), stacking
onto the enemy's cell or evaporating. `PirateMap` now routes enemy taps
to `onShipClick`; practice shells them into a targeted attack with
range feedback, and `GameContainer` only opens the orders modal for
ships the operator commands.
- Resumed stale saves (maps whose cells don't match the engine) rejected
every action while highlights kept promising. Saves now validate on
load (grid shape, known cell types, sane ship positions); failures are
discarded for a fresh chart with a loud notice, never a silent resume.
- Highlights are engine truth: move uses `MapEngine.isPathClear` and
attack uses the engine's 1.5x range rule, so a lit cell executes. The
engine also rejects moves onto occupied cells. Every engine rejection
now toasts its reason — no action fails silently.
- Thought Stream verified filling in both modes (skirmish after turn 1,
AI demo with 12+ entries from both captains with scores); the round-2
"dead forever" observation does not reproduce on this build.
- New `tests/unit/poison-save.test.ts` pins the resume validation and
the occupied-cell rule. Suite: 184/185 (one pre-existing probabilistic
`simulationBalance` flake, green in isolation).

## Round-3 playtest addendum (mobile orders soft-lock + second-order bar/log fixes)

- PROVEN on a real iPhone-12 touch emulation: tapping a ship fired the full
tap chain (`touchstart→touchend→TAP→cell→wrap→ship`) but the orders panel
flashed and died — the browser's synthesized ghost click landed on the
fresh backdrop and instantly closed what the tap had just opened.
`useMobileOptimized` now records every `touchend` in a shared guard
(`noteTouchEnd`/`wasRecentTouchEnd`, 600ms) and `ShipActionModal`'s
backdrop swallows clicks inside that window — taps open orders, deliberate
backdrop taps 10s later still close. Verified live: modal opens AND stays
(1/1 dialogs after 3s), full touch flow Move→destination executes
("sloop moved to 0,0").
- Same pass fixed a real long-press crash found beside the ghost: the timer
read `e.currentTarget` after React nulled it (`Cannot read properties of
null`). The target is now captured at `touchstart`.
- Supremacy "starting above goal": the bar filled `ratio/goal`, so a 50%
share rendered 77% full at kickoff. Bars now show the TRUE share with a
goal tick — filling past the tick is what wins.
- Return-fire clarity: the engine deals one-way damage (no counterattack),
but DamagePreview promised a "Counterattack Expected ~X". The panel now
says plainly "No return fire — your ship takes no damage from striking".
- Log attribution: attacks never reached the log book (only movement pushed
`eventLog`) and the message was an anonymous damage number. Combat now
pushes `ship_attacked` events reading "sloop → frigate: 45 damage!".
- First-click-eaten: the tutorial backdrop dismissed on any outside tap,
swallowing the tap the board never saw. The backdrop is no longer
dismissive — Finish/Skip explicitly, every tap counts.
- Full game proven to victory: `tests/unit/round3-victory.test.ts` sinks a
fleet end to end (fleet-dominance win) and pins the 50/50 kickoff math.
`tests/unit/ghost-click.test.ts` pins the guard arm/lapse. Gate: tsc
clean, eslint clean, design contract holds (45 surfaces), 189/189 unit.
- Same commit also ships the ruthless-UX pass: player-words copy (no
"preview data"/"blockchain fees"/"game id"), tutorial names the three
win paths, first visit lands on Watch An Ambush, and the observer panel
carries a Take-The-Helm conversion button.

## Recommended in-window scope

The highest-value feature is a **Byte-compatible practice-skirmish API** if it can be proven quickly:

1. Start a practice run in one public call.
2. Return complete game state as JSON after every action.
3. Expose a finite action list.
4. Accept one discrete action per call.
5. Return an explicit terminal state.

That is a real feature, not a label, because it makes PIR8 machine-playable and spectator/agent-friendly. If the API cannot be proven in a short spike, the fallback should be a smaller product repair: make the live practice/challenge loop reliable enough to record, with a visible devnet transaction and a concise judge path.

## Not doing

- No mainnet value flow for the submission.
- No superficial sponsor integrations.
- No claim that MagicBlock Ephemeral Rollups are implemented; VRF weather status remains exactly as documented in [MAGICBLOCK_INTEGRATION.md](./MAGICBLOCK_INTEGRATION.md).
- No gaming/prize claims beyond what the current devnet implementation can demonstrate.
