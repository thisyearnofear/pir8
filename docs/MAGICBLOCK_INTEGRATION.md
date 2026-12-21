# MagicBlock Integration Plan

**Status:** MagicBlock VRF delivered **Calm for 4 turns** to the deployed PIR8 program on Solana devnet. This proves the weather callback on a waiting Casual game. It does not prove a port payout, private execution, or the source of the scripted Blackwater storm. Voyage round settlement, attempt IDs and the default denial of manual settlement are local source changes, not a deployed upgrade.

Last reviewed: 2026-12-21

## On-chain evidence as of 2026-12-21

### Finalized request and callback: game 808343882

1. [Create game and request weather](https://explorer.solana.com/tx/3BHH1K8LDTyvw9XinieAbQQUSchCCxT2WDUC332tdjRehaHbnf6mwWnH2pZaJKMYP9imrFGszM23LkZrbNfw8G7X?cluster=devnet) at **535557172**, 16:06:06 UTC. One atomic transaction created the Casual game and made a scoped high-priority request on the base queue. The payer debit was 27,958,375 devnet lamports: 26,697,600 for the game, 455,775 for the tracker, 800,000 for VRF and 5,000 for the transaction.
2. [MagicBlock delivery](https://explorer.solana.com/tx/5KzhdiyuAq1x3pua47WgD91Hi4TQJBJ1kd5ehJGEqrg71Vm8BVDskHUxDrhSDSgdVr5mtNU8VQpe4C5eygoaXjHz?cluster=devnet) at **535557175**, 16:06:07 UTC. Under MagicBlock's `ProvideRandomness`, find PIR8's `CallbackWeatherRandomness` then `Weather settled: Calm for 4 turns`. The callback accounts are the scoped identity `3dfqyy2Cv7fxcCMdn6ryX4YsrfaMxPCHXKexJWhRr4GE`, the [weather tracker](https://explorer.solana.com/address/9ae28b3LKMMA7wcHaemcvVMCFRanqfahLoEkfAxbPi5C?cluster=devnet) and the [same game](https://explorer.solana.com/address/9k9dG7vWzCaUDd1857k8jgv8pymVX5sAepKYRF2Gwpef?cluster=devnet). The forwarded argument was 91 in both transactions. The oracle provided the 32 random bytes, not the caller.
3. The finalized tracker showed one request, one settlement and no pending byte. The decoded game was `Waiting`, `Casual`, `Calm`, duration 4. The SDK's 1–100 roll from the callback bytes was 9 (Calm); `2 + randomness[0] % 4` was 4. Failed delivery transactions in the same account history are not additional settlements. One successful high-priority draw does not establish a latency guarantee or explain previous unfulfilled requests.

Reproduce the check without a wallet, or open `/proof` in this build:

```sh
node scripts/inspect-weather-request.mjs 3BHH1K8LDTyvw9XinieAbQQUSchCCxT2WDUC332tdjRehaHbnf6mwWnH2pZaJKMYP9imrFGszM23LkZrbNfw8G7X --require-callback
```

The inspector checks finalized transaction metadata against the SDK's scoped request layout and the deployed callback instruction. It verifies the successful direct VRF-to-PIR8 invocation, matching argument, addresses, settlement log in that invocation and tracker counters. It relies on Solana RPC and the VRF program's own proof verification; it does not independently verify the cryptographic proof. It deliberately declines certification for multi-request games or ambiguous history (including a request outside the last 12 tracker transactions). Use `/proof?request=<signature>` to inspect another PIR8 request. `--require-callback` exits 1 if the request is valid but no delivery is certified, 2 for invalid input or unavailable evidence.

### Earlier requests and negative controls

**Blitz v11 — 2026-12-20 23:12:25 UTC.** [Created game 808343881](https://explorer.solana.com/tx/4kZHQ2bA4BG5GpnRks1kVnTFrxqsN6KZtp9MYsiRP81k1NFGP4NmVSiwDf5C5Te6UZuRaMhR86RMiWYB4tHKDfe8?cluster=devnet) and sent [one standard VRF request](https://explorer.solana.com/tx/4DhDdWmPAkoVtqCvTxenCcQQ5TKbsvpAmTYdUbuTHypmJUCYkLGFxkYoSuVQzvqraygSbG9BjYjL17C2AvHen5V?cluster=devnet). Finalized at slot 535303102 with caller seed 170. The logs show RequestWeatherRandomness and a successful CPI into the MagicBlock VRF program. This proves acceptance only. [Weather tracker](https://explorer.solana.com/address/BwD4UasHGsGyrreX2DxzusUExecuRb2SeNwrRuWs15bE?cluster=devnet).

**Read-only follow-up, December 21 UTC.** The tracker showed one request, zero settlements and a pending seed. Its finalized Solana devnet history contained only the request. At slot 535322001 neither the game key nor the tracker key occurred in the raw bytes of the [base queue](https://explorer.solana.com/address/Cuj97ggrhhidhbu39TijNVqE74xvKJ69gDervRUXAxGh?cluster=devnet). The application's pending flag does not prove that work is still queued. The [service status feed](https://status.magicblock.app/api/services) reported the devnet VRF oracle operational in Asia, Europe, USA and TEE, with zero reported downtime minutes for December 20 and December 21 to date. This does not establish delivery, a purge, or the reason for non-delivery. No new request or manual settlement was made. For investigation by the operator, provide the request signature, slot, queue and weather tracker above.

On 2026-11-27 two separate PIR8 games produced the records below:

- **VRF request** — game `787339170`, signature
  [`cPMBJE8HjomNY2pmbGYAQdmdKfBDoAy1igQ2XNsqZdxs8QK1sgRfdj1DPFn5Nxk9yCEdQ3M2atwQcX2Ah2t54Md`](https://explorer.solana.com/tx/cPMBJE8HjomNY2pmbGYAQdmdKfBDoAy1igQ2XNsqZdxs8QK1sgRfdj1DPFn5Nxk9yCEdQ3M2atwQcX2Ah2t54Md?cluster=devnet),
  confirmed 13:49 UTC at slot 526887971. Its weather account
  [`9dzJu2ovAjaEjHft1SpqKjgrMatTXB9xTQXD98fRWUa2`](https://explorer.solana.com/address/9dzJu2ovAjaEjHft1SpqKjgrMatTXB9xTQXD98fRWUa2?cluster=devnet)
  still showed 1 request and 0 settlements on Dec 20 — no settlement was
  recorded.
- **Debug settle** — a *different* game settled to fog via signature
  [`5L1T7mZLDpqrRFRMb4c6ZpELbvzZZfxRAhviGwjoPm8XrfaozLMy5WUnj54UZnVeqH4SXVNSR49dKdGHj1xzCgJ4`](https://explorer.solana.com/tx/5L1T7mZLDpqrRFRMb4c6ZpELbvzZZfxRAhviGwjoPm8XrfaozLMy5WUnj54UZnVeqH4SXVNSR49dKdGHj1xzCgJ4?cluster=devnet).
  This is a manual `DebugSettleWeather` instruction — dev tooling, **not**
  an oracle callback and not proof of fulfillment.

Inspect the request (not the debug transaction) read-only — no signer needed:

```bash
node scripts/inspect-weather-request.mjs 4DhDdWmPAkoVtqCvTxenCcQQ5TKbsvpAmTYdUbuTHypmJUCYkLGFxkYoSuVQzvqraygSbG9BjYjL17C2AvHen5V
```

For a fresh high-priority probe, first simulate with a public payer, unused game ID and nonzero seed. The preview does not load a wallet or submit anything:

```bash
node scripts/prove-weather-vrf.mjs --preview <public-payer> <new-game-id> <seed>
```

Only after separate approval, replacing `--preview` with `--send-once` signs and submits the quoted transaction. It checks the cluster, program, signer and simulated debits first. The legacy no-argument invocation also **spends devnet SOL** using separate create and standard request transactions. Do not resubmit on a timeout; inspect the original signature first.

### Upgrade notes (new attempt binding)

- Callbacks are bound to a per-game attempt id (1–255, `request_count + 1`),
  so a settled request can never be resurrected: **max 255 attempts per
  game**. Pre-upgrade games carry random caller seeds as their request
  history and are **not safe to mix** with the attempt scheme — new games
  only.
- Requests have no automatic cancellation path; a pending request stays
  pending until settlement or replacement; callbacks for completed games
  are ignored.
- `debug_settle_weather` is denied by default and compiles in only with the
  `dev-weather-debug` Cargo feature.
- The frontend reads the new economy only when
  `NEXT_PUBLIC_CHAIN_WEATHER_ECONOMY=true` — set it **after** the canonical
  program upgrade ships and the app is rebuilt.

## Weather in regular play (implemented locally)

Follow the [main-game plan](../plans/living-treasure-sea.md). The barometer shows the active forecast; the ledger shows the queued one. The round receipt explains what a port earned, what an interception denied and which forecast priced the round. Practice labels scripted or simulated conditions. Only competitive state with an authenticated source can claim an oracle outcome.

Request -> pending -> authenticated callback -> queued forecast -> next eligible round -> expiry. In local `Voyage` games the matching callback logs `Weather queued` and parks the forecast in the mode's `queued` slot — it reprices **the next round**, never the live one; a legacy game (or a Voyage game still `waiting`) logs `Weather settled` and applies immediately. New requests are refused while a forecast is queued, and `debug_settle_weather` is denied for Voyage entirely. Legacy accounts keep manual `collect_resources` at the flat 5; Voyage creation emits `{ voyage: { intercepts: [0;4], queued: null } }` only for new Casual games behind `NEXT_PUBLIC_CHAIN_WEATHER_ECONOMY`, and the client reads rules from the **account's mode** (`rulesVersion: 2`), not the flag. `reset_game` refuses Voyage accounts so stale oracle attempts can't be replayed into a fresh match.

Toolchain note: the [compatibility spike](../plans/blitz-vrf-spike-plan.md) used Anchor 0.32.1 and `ephemeral-rollups-sdk@0.18.0` with `anchor-compat,vrf`. It compiled to BPF and produced accepted devnet VRF requests on 2026-11-27.

### VRF request lifecycle (researched 2026-11-27)

Sources: MagicBlock status API (`vrf_oracle` Operational on all devnet regions, no outage reported Nov 2026), `solana-vrf` repo, fellow Blitz builder BlitzMine, production precedent (Jungle Fun: 1,028 VRF pulls on launch day on the same base queue).

- **Request acceptance ≠ fulfillment.** The oracle picks up requests on its own schedule; acceptance only means the fee was paid and the request entered the queue.
- **Purge eligibility is not cancellation.** A base-layer request becomes purgeable ~121–124s after creation. It can still be fulfilled until the purge runs. A purge does not refund the fee.
- **Observed devnet behavior (spike `88YCejHK...`, queue `Cuj97...`):** 6 requests (regular + high-priority + fresh wallet) accepted with correct fees but never called back over ~40 min, while another program's callback fulfilled in ~1s in the same window. Do not infer a purge or its cause from an empty queue. The client must assume starvation is possible.
- **Request recovery:**
  - show a delay after 60 seconds; the local retry control does not prove expiry or cancel the original request;
  - fresh `caller_seed` per attempt; record the current request as the only fulfillable one;
  - callback binds effects to the expected request identity (match stored seed/nonce), rejects superseded requests, and is idempotent (duplicate callbacks must not settle twice);
  - UI exposes `randomness pending` as a first-class state, never a final result.
- Use DEFAULT_QUEUE on Solana. Test DEFAULT_EPHEMERAL_QUEUE only with compatible writable accounts on the same ER; switching a queue address is not a migration or a guaranteed fix.
- **Compute budget:** the isolated spike's debug probe simulated at 849 CU. That is not a budget for the canonical game. The December 21 delivery logged **295,622 CU** for PIR8 and **330,751 CU** for the VRF instruction including that CPI, with a 400,000 CU transaction limit. Re-measure an active Voyage before rollout. The successful priority request does not establish why standard requests were not delivered.
- **Isolated spike:** MagicSVM demonstrated a local callback for the spike, not a live oracle result for PIR8. The reason the devnet request did not settle remains unknown.

## Competitive architecture (proposed, not deployed)

Start with base-layer VRF. Test the delegated path separately. Require a successful request, scoped callback for the matching attempt and a receipt showing the expected economic effect. Local tests do not demonstrate hosted fulfillment.

| Responsibility | Proposed boundary |
| --- | --- |
| Match identity, rules, final results | Solana base layer. Confirm the final state there after commit and undelegation. |
| Active board, fleets, weather and income | Co-locate writable state on a compatible rollup if delegated. Measure size and commit cost before changing account layout. |
| Captain orders | Separate permissioned accounts on a Private Ephemeral Rollup. Fund, delegate and restrict access before writing secrets. Disclose only permitted results; scrub private bytes before public commit and close permissions before cleanup. |
| Match signing | Enforce the captain, match, action allowlist and expiry in the program. No asset transfers. Signing convenience is not confidentiality. |
| Round deadlines | Evaluate Hydra cranks with an authenticated trigger and an idempotent hold-on-timeout rule. Verify the transition, not just the schedule. |
| Spectators and replays | Publish redacted round receipts, not raw private state. Distinguish rollup confirmation from durable settlement. |

Validate base and delegated paths separately, including wrong queues, denied reads, callback errors, missed deadlines, reconnects and final state recovery. Do not claim private execution or live settlement without evidence.

## Evidence in play

Start from `/` and follow the [match walkthrough](../plans/demo-script-vrf-weather.md). Keep `/proof` as a secondary inspector. A recorded practice run, a confirmed VRF request and a verified callback prove different things. Keep the dated Explorer links above independent of any scripted practice footage.


## Risk notes

- Keep all hackathon demonstrations on devnet with test value.
- Avoid real-money gambling language; emphasize skill-based competition and test prizes.
- Session-key privacy and MagicBlock privacy/ER features are separate concepts. Do not conflate them.
- If SDK or Anchor version compatibility cannot be resolved quickly, it is better to skip a rushed submission than ship a non-working integration.

## References

- [Ephemeral Rollups quickstart](https://docs.magicblock.gg/pages/ephemeral-rollups-ers/how-to-guide/quickstart)
- [MagicBlock VRF quickstart](https://docs.magicblock.gg/pages/verifiable-randomness-functions-vrfs/how-to-guide/quickstart)
- [MagicBlock examples](https://github.com/magicblock-labs/magicblock-engine-examples)
- [MagicBlock AI dev skill](https://github.com/magicblock-labs/magicblock-dev-skill)
- [MagicBlock private match template (rock-paper-scissors)](https://docs.magicblock.gg/pages/templates/rock-paper-scissors)
- [MagicBlock VRF best practices](https://docs.magicblock.gg/pages/verifiable-randomness-functions-vrfs/how-to-guide/best-practices)
- [MagicBlock Hydra cranks](https://docs.magicblock.gg/pages/tools/crank/introduction)
- [MagicBlock session keys](https://docs.magicblock.gg/pages/tools/session-keys/introduction)
