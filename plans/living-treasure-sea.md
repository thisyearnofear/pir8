# Integrate The Living Treasure Sea into PIR8

**Decision: one playable game at `/`.** [Product vision](../docs/VISION.md) | [MagicBlock status and receipts](../docs/MAGICBLOCK_INTEGRATION.md) | [Walkthrough](demo-script-vrf-weather.md) | [Sound design](sound-design.md) | [Living miniature sea](miniature-sea.md)

**Status: Voyage deployed and oracle-rate path verified on devnet.** `/blitz` redirects into the same game at `/`; production has `NEXT_PUBLIC_CHAIN_WEATHER_ECONOMY=true` and weather debug disabled. Blackwater and Daily Storm remain scripted practice. On December 21, active Voyage game `808343884` received an [authenticated devnet callback](../docs/MAGICBLOCK_INTEGRATION.md), queued Calm for five rounds, activated it at the first wrap and settled the next round at the oracle-priced 6 gold/port rate. Because the proof game had no claimed route, a **positive** oracle-priced payout remains unverified. Remaining gaps before competitive play: that positive payout, hidden orders (intercepts are currently **public**), a daily publisher and independent score validation.

## 1. Give the main game a real economic choice

Start with an ordinary wallet-free skirmish. A sloop chooses a port or a wreck. Each captain can order one frigate to intercept a route before seeing the rival's choice. Lock the practice rival's order before the player commits; disclose that this is a simulation, not confidential execution. Preview both possible returns rather than revealing the rival's plan.

The following is the **proposed rule for new matches**. Current treasure tiles generate 10 gold repeatedly. Change a wreck to one salvage opportunity worth 10, consumed on resolution even if intercepted. A controlled port pays each round it is held. A successful interception denies the first payout only: no salvage or one missed port payment. No second credit for the same cargo. A blockade affects gold, not crew. These are route returns, not match scores.

| Forecast held for two rounds | Port | Port if blockaded | Wreck | Wreck if intercepted |
| --- | ---: | ---: | ---: | ---: |
| Trade winds | 16 | 8 | 10 | 0 |
| Calm | 12 | 6 | 10 | 0 |
| Clear / expired | 10 | 5 | 10 | 0 |
| Fog | 8 | 4 | 10 | 0 |
| Storm | 4 | 2 | 10 | 0 |

With open routes, trade winds favor the port and a storm favors the wreck. If Reef guards the wreck in a storm, the port wins 4 to 0. Show the player why. Outside this example, quote only known weather and ownership; label assumptions for later rounds.

**Engine work:** Change the shared rules in `src/lib/pirateGameEngine.ts`, `src/lib/engine/weather.ts` and `src/lib/engine/resources.ts`, not a page-specific score formula. Record depleted wrecks and resolved interceptions in versioned match state. Settle from actual map ownership once per round, with no second manual collection. Mirror the rules in `programs/pir8-game/src/state/game.rs` and `instructions/{gameplay,weather}.rs` under that crate's `src/`. Keep existing matches and recorded results on their original rules. The deployed Rust program now uses automatic Voyage wrap settlement; keep program, IDL and client versions aligned before any further rollout.

## 2. Play Blackwater on the same table

- `app/page.tsx` already mounts `GameShell`. Use `src/components/EmptyStateView.tsx`, `src/hooks/usePracticeModeController.ts` and `src/store/practiceSlice.ts` for entry and restart. First-voyage hints are dismissible. Ordinary play must work without any scenario link.
- Move reusable setup from `src/lib/blitzDrill.ts` into versioned scenario data: initial board, fleet, objective, weather source, opponent policy and rules version. A scenario configures a match; it never owns a second action loop, UI, payout function or predetermined winner.
- Use `PirateMap`, `ChartStage`, `InstrumentStrip` and the captain's ledger for plotting, risk previews, resolution and receipts. Use the [chart-table style](../DESIGN.md) and [motion budget](../MOTION.md). Keep hit targets aligned during planning. Put cinematic close-ups in resolution or replay, not under a moving pointer. Make effects cancellable. Keep the flat chart equally playable.
- Replace the home demo link with an in-game invitation. Only after parity, retire the standalone page and its wallet-provider special case. Old `/blitz` links should open the same in-game encounter through `/`, not strand existing visitors. `/proof` stays an optional inspector; the ledger explains the outcome without leaving play.

## 3. Resolve one round, publish one receipt

1. At a round boundary, activate the eligible forecast for both captains and freeze the rate. Never change the price halfway through planning.
2. Plan privately, seal both orders or hold on deadline, then resolve movement, interceptions, combat and control in a fixed, versioned order. Document collision and tie rules before enabling competitive play.
3. Apply each eligible payout once, record the rate and reason for every delta, then tick weather once. Replaying a request or reconnecting cannot pay twice.
4. Publish a redacted round receipt keyed by match and round: rules version, forecast source, allowed events, control changes, income breakdown and resulting totals. Mark a result final only after the authority for that mode confirms it.

Extend `src/lib/battleMoments.ts` and `src/lib/shareLinks.ts`. Today's before/after snapshots support viewing, not full re-simulation. A playable position needs deterministic inputs and a versioned rival policy, not just a screenshot or a seed. Reopen it in the main game as a fresh unranked attempt. Serve only public information while a match is live; do not put secret orders in URLs, logs, replay payloads or agent responses.

## 4. Make the daily challenge fair

Publish one scenario per day for every captain, including the board, starting resources, rules version, weather schedule and rival policy version. Fix the mapping from randomness to that schedule before requesting the draw. Use one authenticated outcome to define that day's shared conditions, not one roll per visitor. The current per-game tracker is not a daily publisher. A pending draw cannot be advertised as verified: retain a dated earlier verified challenge if available or offer clearly labelled practice. Never silently substitute a scripted result. Validate scores independently before ranking human or agent entries.

## Acceptance checks

- Start at `/` on phone and desktop without a wallet. Forecast, order, resolve, inspect income and replay without visiting a competition route. Repeat in an ordinary skirmish and Blackwater.
- Exercise every row of the table, including a second collection attempt, captured port, depleted wreck, eliminated captain and weather expiry. Compare identical TypeScript and Rust fixtures before switching on chain-backed rules.
- Check delayed, duplicate, wrong-game, superseded and post-match callbacks. No double payout, retroactive repricing or verified badge for debug settlement.
- Replay a shared decision in a fresh session. Identical inputs reproduce the same public result; changing the order can change it. Live observers see no future moves. Test keyboard, touch, reduced motion, flat chart and the old link.
