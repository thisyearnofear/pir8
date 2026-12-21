# PIR8: Captain's Gambit - Blitz release plan

**Draft for review, 21 December 2026.** No gameplay changes yet. Branch: `feat/captains-gambit`. Working window: 20:15 UTC on 21 Dec to 08:15 UTC on 22 Dec. This is our internal cutoff, not a confirmed portal deadline. Check the [Blitz v11 form](https://build.magicblock.app/?event=18&stage=blitz#submit) now. If its countdown is earlier, move the submission forward and cut scope, not the submission buffer.

## One game, one submission

Submit **PIR8** once. Captain's Gambit is the featured five-round encounter inside PIR8, not a new app, brand, rules fork or second entry. The question connecting the game and MagicBlock is: **When the weather changes what a port earns, can you outread the other captain?**

| What a judge does | What they learn |
| --- | --- |
| Open [PIR8](https://pir8app.netlify.app/) and press Set Sail | Command Tide against Reef. Most gold after five rounds wins. No wallet, form or mode picker. |
| Tap a port or wreck, then give the frigate an order | See the return if open and if intercepted. Orders are editable until one confirmation. |
| Reveal both plans and watch the ships resolve | See which move worked, which failed, and why the score changed. The next forecast changes the next decision. |
| Finish, inspect the turning point and rematch | Try another opening without replaying a compulsory script. |
| Follow Weather proof in the logbook or results, then Sail this forecast | Inspect the real devnet draw and try its conditions in the same practice encounter. No new transaction. |

This is the **target** path. Production currently opens scripted Blackwater. Keep Blackwater as a guided encounter in the harbor and preserve `/?voyage=blackwater`, dated Daily Storm links, `/blitz`, existing saves, wallet games and `/proof`. Give Gambit `/?voyage=gambit` for direct testing. Change Set Sail only in the approved release candidate after the checks below pass.

## Make the weather connection playable

- **First sail - Practice / scripted forecast.** Trade winds (8 gold per port) in round 1, storm (2) in rounds 2-3, Calm (6) in rounds 4-5. Show current and next rates before locking orders. A wreck pays 10 once. Holding a port through the last two Calm rounds can yield 12, but a blockade can cost one payment. These are route returns, not promised scores.
- **Sail this forecast - Practice / recorded devnet forecast.** From the specific Voyage receipt, open `/?voyage=gambit&forecast=808343884`. Reuse the same map, controls, opponent policy and resolver. Replace only the weather schedule: base 5 in round 1, then the recorded five-round Calm forecast from round 2. Only four Calm rounds fit this match. This is a local what-if, not a replay of the original captains' actions, a fresh draw or an on-chain result.
- **Evidence - read only.** Source the preset from one versioned record keyed to the known request and callback in [weatherProof.ts](../src/lib/weatherProof.ts), not arbitrary URL weather. Link back to [the inspector](https://pir8app.netlify.app/proof) without losing an active match. Scope example wrap links and the preset action to the matching signature, never an unrelated custom request. Unknown presets must not acquire a proof label. If RPC fails, keep practice playable and label the record historical, not freshly verified.

The existing [Voyage evidence](../docs/MAGICBLOCK_INTEGRATION.md) is separate from either practice score. Game `808343884` on Solana devnet: request slot `535588565`, authenticated MagicBlock callback `535588568`, forecast activation `535588588`, settlement `535588592` at `rate=6`. Neither player owned a route, so **0 gold was paid**. The [inspector](../src/lib/server/weatherReceipt.mjs) checks the finalized request, tracker and matching callback; the two wrap logs are separate Explorer evidence. Only the weather and settlement rules are shared with deployed Voyage, not simultaneous planning. No claim of positive payout, private on-chain orders, mainnet play, ranked validation or Ephemeral Rollups.

## First playable: decisions, not chores

Keep the 10x10 chart, with the action concentrated around three ports, two wrecks and four ships. Both captains start with equal gold, one home port, a sloop and a frigate. A neutral port, a wreck and a vulnerable enemy route must all be actionable on the opening tide. No fixed opening kill, mandatory claim turn or automatic winning route.

1. **Plan.** Freeze public positions and weather. Reef chooses both orders from that snapshot, past revealed rounds and a seeded tie-break before any player input. Favor durable port control in fair weather, salvage in storms and disruption when behind. Never read the player's pending orders. This is simulated secrecy, not secure multiplayer.
2. **Command.** Tap a ship and a highlighted target, or use the equivalent keyboard controls. Sloop: capture, salvage or sail. Frigate: intercept a route, fire a broadside or reposition. Either ship may hold. Show reach, forecast, normal/blocked gold and the reason an order is invalid. Require explicit confirmation for the pair; no silent movement on tap.
3. **Reveal.** Validate both plans against the frozen board. Resolve movement together: conflicting destinations bounce, and occupied starting cells stay blocked. Broadside fire targets a ship in range at reveal; a hit interrupts its capture, salvage or interception for this tide, not future turns. Resolve fire simultaneously so player order gives no advantage. Then apply successful claims and interceptions. Use one clear reason per failed order. These are proposed practice rules, not changes to the contract.
4. **Settle.** Use the outgoing port rate, pay each held port once, consume salvaged wrecks even when denied, clear intercepts and only then advance the forecast. Use one round receipt for the ledger, animations and score. Example: Reef intercepts a wreck; the wreck yields 0 instead of 10, but a separate storm port still pays 2. Never show coins for denied salvage.
5. **Finish.** After the fifth settlement compare actual gold; equal scores draw. Show the largest round swing with its cause, not an invented claim about what would have won. Rematch deals a fresh seed. If time permits, retry that round from the saved pre-order snapshot with the same rival plan, marked unranked and without rewriting the original result.

## Implementation boundaries

| Area | Reuse and change |
| --- | --- |
| Entry | [GameShell](../src/components/GameShell.tsx) and [harbor](../src/components/EmptyStateView.tsx): one entry flow; never hijack an active game. Preserve the default until promotion. |
| Match | [Practice store](../src/store/practiceSlice.ts) and [game engine](../src/lib/pirateGameEngine.ts): versioned scenario setup, seeded rival and a pure paired-order resolver. Keep transient plans outside public history. Do not run the existing sequential AI or a second settlement on this path. |
| Economy | Reuse [portGold and settleRoutes](../src/lib/engine/weather.ts); compare against [Voyage settlement](../programs/pir8-game/src/state/game.rs). No copying prices into the HUD. |
| Presentation | [PirateMap](../src/components/PirateMap.tsx), [chart](../src/components/chart/ChartStage.tsx) and [ledger](../src/components/hud/VoyageLedger.tsx): one chart with contextual orders. Remove Blackwater-specific assumptions for Gambit only. Keep flat view, reduced motion, mute and skip. |
| Proof | [Proof page](../app/proof/page.tsx): show origin, linked wrap evidence and a return to the same playable encounter. Public base-layer devnet reads only. No new requests, accounts, contracts, signatures or delegated state. |

## Twelve-hour delivery order (UTC)

| Time | Deliverable and decision |
| --- | --- |
| 20:15-20:45 | Review scope. Owner checks portal login, wallet, form availability and video hosting now. Keep the current site, repo, proof links and Stormfront footage as the fallback submission kit. |
| 20:45-23:15 | Build and test one full five-round encounter with both forecast presets, receipts and seeded rival. If paired resolution is unreliable, cut the optional retry and extra effects first. |
| 23:15-01:45 | Wire harbor, chart, order previews, result, rematch and proof round trip. By 01:45 one person should be able to play from harbor to verdict without developer help. |
| 01:45-03:15 | Test on desktop and phone layouts. Observe at least two uncoached players if available. Adjust confusing choices, pacing and dominant openings, not art scope. |
| 03:15-04:45 | Freeze features. Validate the clean release candidate in Daytona. If the game or evidence path fails, keep the existing production build and record that instead. |
| 04:45-06:15 | With approval, publish the tested candidate and verify production, or stay on the known-good build. Record a single demo of the exact submitted version. |
| 06:15-07:15 | Host and check the demo signed out. Confirm the public repo, site, proof and program links match the release. Owner reviews and submits; save the confirmation. |
| 07:15-08:15 | Reserve for upload, login or form trouble. No new features or last-minute chain work. |

All builds, tests, simulations, browser automation, recording and packaging run in an approved private Daytona sandbox via CLI. The Mac is for edits and lightweight orchestration. No production change, new paid resources, credential transfer or public submission without specific approval.

## Release checks

- [x] Same seed and orders reproduce results. Swapping seats gives no resolution priority. Check collisions, mutual fire, missed attacks, blocked and depleted wrecks, port recapture, fifth-round draws and duplicate confirmation.
- [x] At least three plausible openings lead to different consequences. Test a port rush, salvage rush and disruption. Reef's plan cannot change when the player edits a route. No early reveal in UI, links or logs.
- [x] Check both weather schedules, including the 5 to 6 boundary. The proof example never appears as the player's score. Check invalid requests and unavailable RPC. Regression-test Blackwater, Daily Storm, `/blitz` and ordinary practice saves.
- [x] Complete a match, rematch and exit on desktop and narrow mobile. Check touch, keyboard, flat chart, reduced motion and mute. Aim for a first meaningful choice within 15 seconds and a match under five minutes. Ask what decided the result and observe voluntary rematches; report untested human reactions as unknown.
- [x] Remote lint, typecheck, design contract, unit tests and production build pass. Verify the draft and final URLs, `/proof` and Byte smoke. Update the [walkthrough](demo-script-vrf-weather.md) and README to match only what actually ships.

## One submission package

One public [game](https://pir8app.netlify.app/), [repository](https://github.com/thisyearnofear/pir8), hosted demo and [Explorer callback](https://explorer.solana.com/tx/pp5GRRndoQan1HwXi26p5dp9F3BHzhyjtSVGvhLFpAWa8RActvCF4EotCyHb9fEGXbRnWfPLxDSzSH8pZpyoMCn?cluster=devnet). Program: `2TZwkCc8ffz7NGWYF3koXyRm75DHq9VL9kvHxXZu8kLy` (devnet). Use Games as the primary category. The theme connection is competition over weather-priced routes, not ownership of real-money assets.

Aim for a 60-90 second demo: open on a hard choice, show the reveal and the gold delta, inspect the separate authenticated callback and rate log, then return to the same chart under the recorded forecast. Close on the result and rematch. In fallback footage show scripted Blackwater and the separate Voyage proof only. Never mix unreleased footage with a different public build.

**Out of scope:** new art systems, multiple rival personalities, campaign, progression, ranked multiplayer, private execution, mainnet, paid entry and new oracle transactions. Revisit after players show they want another match.
