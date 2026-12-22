# MagicBlock Integration Plan

**Status:** the upgraded Voyage weather path is **live on Solana devnet**. MagicBlock first delivered **Calm for 4 turns** to a waiting Casual game; after the canonical program upgrade, active Voyage game `808343884` received an authenticated callback that queued **Calm for 5 rounds**, saw that forecast activate at the next round boundary, and logged automatic settlement at the oracle-priced **6 gold/port** rate. This proves the deployed callback, queueing and round-rate path. Separately, the `pir8-match-session` program below proves private execution of the sealed-order protocol inside the TEE Private Ephemeral Rollup. Neither yet proves a positive claimed-route payout or the source of the scripted Blackwater storm.

Last reviewed: 2026-12-22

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

### Program upgrade and active Voyage proof: game 808343884

1. [Canonical program upgrade](https://explorer.solana.com/tx/HXLSBzFHKHiWYArsASjHvjBANoncmDLgEGEHv6Zpr4pYua6exWj5ByxGgQfPZXy4uzr4w2ZGS3YVnRGruZZq4Cc?cluster=devnet) at **535578595**. The deployed ProgramData length is 427,400 bytes; the bytes after the 45-byte loader header hash to `95742d79384866830e1aaa96c411981caa495188d1d5157ce55dd0f5c2f1539e`, matching the production artifact built without `dev-weather-debug`. Current devnet requires sBPFv3 for new deployments/upgrades (SIMD-0500), so the artifact was built with platform-tools v1.58 using `--arch v3` and deployed with an Agave 4.5 CLI.
2. [Active Voyage setup and weather request](https://explorer.solana.com/tx/292Pzygp9tGgsLcbaWam71vXQeyppiEABwfzrnWnnKCKSWpL2Fw9QN7PaQYQaLsXi1PaZh6vGQMjebRdMcarf4FG?cluster=devnet) at **535588565**. One atomic transaction created game `808343884`, joined two players, started the Voyage and made a scoped high-priority request. The unsigned simulation matched the signed debit exactly: **227,963,375 devnet lamports** including game rent, the weather tracker, two 0.1 SOL entry fees, the oracle fee and network fee. The disposable game's entry fees remain locked in that test game.
3. [Authenticated Voyage callback](https://explorer.solana.com/tx/pp5GRRndoQan1HwXi26p5dp9F3BHzhyjtSVGvhLFpAWa8RActvCF4EotCyHb9fEGXbRnWfPLxDSzSH8pZpyoMCn?cluster=devnet) at **535588568**. The direct VRF-to-PIR8 logs show `CallbackWeatherRandomness` then `Weather queued for next round: Calm for 5 rounds`. PIR8 consumed **316,002** inner compute units; the complete VRF instruction consumed **349,442 of 399,851** CU. This is the real post-upgrade budget measurement.
4. [First round wrap](https://explorer.solana.com/tx/i9zCNvTbVUwqBJNBhZF1Tfo3WxdbQFx9v1XBC2AHPi2BV2wLrUvQvK6Wapoyn1XhRHVG5rmxpfQiM41xZ9yVXG9?cluster=devnet) at **535588588**. Round 1 settled at the outgoing base rate 5, then the authenticated Calm forecast activated for five rounds.
5. [Oracle-priced settlement wrap](https://explorer.solana.com/tx/5vAhBd8WMGKA7iWShRJ1rrRuuZa35tPzLPpSp1nGsCAZ1uqaS9kKCwxuUpDhsMaCEWkmAWt7aUEoq3oSWVj4Tot1?cluster=devnet) at **535588592**. Round 2's automatic settlement logs use `rate=6`, the Calm port rate. The wrap instruction performing settlement consumed **32,649 CU**. Because neither test captain had claimed a route, the logged payout was `0g 0c 0s`; this verifies the deployed settlement pass and oracle-priced rate, not a positive economic payout.

Reproduce the Voyage setup simulation or inspect the request read-only:

```sh
node scripts/prove-voyage-weather.mjs --preview <public-payer> <new-game-id> <seed>
node scripts/inspect-weather-request.mjs 292Pzygp9tGgsLcbaWam71vXQeyppiEABwfzrnWnnKCKSWpL2Fw9QN7PaQYQaLsXi1PaZh6vGQMjebRdMcarf4FG --require-callback
```

`--preview` requires a fresh unused game ID; do not recreate the already-used `808343884` account. `--send-once` signs only after the same cost check and requires separate approval.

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
  `NEXT_PUBLIC_CHAIN_WEATHER_ECONOMY=true`. Production was rebuilt with this
  enabled after the canonical upgrade; `NEXT_PUBLIC_ENABLE_WEATHER_DEBUG`
  remains false.

## Weather in regular play (deployed for new Voyage accounts)

Follow the [main-game plan](../plans/living-treasure-sea.md). The barometer shows the active forecast; the ledger shows the queued one. The round receipt explains what a port earned, what an interception denied and which forecast priced the round. Practice labels scripted or simulated conditions. Only competitive state with an authenticated source can claim an oracle outcome.

Request -> pending -> authenticated callback -> queued forecast -> next eligible round -> expiry. In active `Voyage` games the matching callback logs `Weather queued` and parks the forecast in the mode's `queued` slot — it reprices **the next round**, never the live one; a legacy game (or a Voyage game still `waiting`) logs `Weather settled` and applies immediately. New requests are refused while a forecast is queued, and `debug_settle_weather` is denied for Voyage entirely. Legacy accounts keep manual `collect_resources` at the flat 5; Voyage creation emits `{ voyage: { intercepts: [0;4], queued: null } }` only for new Casual games behind `NEXT_PUBLIC_CHAIN_WEATHER_ECONOMY`, and the client reads rules from the **account's mode** (`rulesVersion: 2`), not the flag. `reset_game` refuses Voyage accounts so stale oracle attempts can't be replayed into a fresh match.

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
- **Compute budget:** the isolated spike's debug probe simulated at 849 CU. That is not a budget for the canonical game. The real post-upgrade active-Voyage callback consumed **316,002 CU** inside PIR8 and **349,442 of 399,851 CU** for the complete VRF instruction. It fits current devnet, but the margin is not a latency or future-upgrade guarantee. The successful priority request does not establish why standard requests were not delivered.
- **Isolated spike:** MagicSVM demonstrated a local callback for the spike, not a live oracle result for PIR8. The reason the devnet request did not settle remains unknown.

## Private Ephemeral Rollup: sealed-order match sessions (deployed, proven)

**Status as of 2026-12-22: the `pir8-match-session` program is deployed on devnet and the sealed-order
protocol is proven end-to-end.** Program id
[`DWF1KGBoW2ZzuZiKFu9oT9H3KMMygowRp3FkXym5mEwU`](https://explorer.solana.com/address/DWF1KGBoW2ZzuZiKFu9oT9H3KMMygowRp3FkXym5mEwU?cluster=devnet).
The protocol — adapted from MagicBlock's rock-paper-scissor example — runs the simultaneous hidden-order
commitment at the heart of Captain's Gambit inside the devnet TEE Private Ephemeral Rollup:

1. [Create + delegate transaction](https://explorer.solana.com/tx/3r4Kczu89JrZe1ETmKKGsy7FJ5wFzGPKao5iHY9Z9JKf6BbaMbGBDoB8cknGax15bXA2jemXEwfeu8a9gPdZSnBB?cluster=devnet) —
   the session PDA plus one `SealedOrders` PDA per side are created and delegated to the devnet TEE
   validator `MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo` in a single base-layer transaction. On base
   layer all three accounts become owned by the delegation program `DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh`.
2. Ephemeral permissions are initialized inside the rollup: the session readable by both participants,
   each order PDA private to its owner alone. Privacy is enforced by the TEE validator's access control —
   reads require an auth token whose pubkey is a permission member. It is not commit-reveal hashing and
   not client-side convention.
3. **The privacy proof**: across five rounds, a third observer keypair's authenticated reads of both
   sealed order PDAs returned nothing while the owner's reads succeeded. After both sides sealed a round,
   `reveal_round` copied both order blobs into the session transcript and flipped all three permissions
   public in one atomic instruction — neither side can see the other's orders before committing their own,
   and neither can backrun the reveal.
4. [Finalize transaction](https://explorer.solana.com/tx/f99u6efAHFjjE7TKxJDRGFQJk5hvMe9LqecfDi6vBkLuAQxtuyWeKXtPbRgn3nAujPQwMfSxJ9PwSy7e4f11kJa?cluster=devnet) —
   after round five the session and both order PDAs committed and undelegated back to base layer. The
   [session account](https://explorer.solana.com/address/ZHNLKFJ37PvhkX2K1jMLSpJut3ATkBoYSYaAnXYAHE2?cluster=devnet)
   is the match receipt: all five rounds of both sides' orders, immutably inspectable.

Reproduce end-to-end — exits non-zero if any privacy or transcript check fails:

```sh
pnpm tsx scripts/match-session/prove.ts
```

**Honest boundary.** What the rollup protocol guarantees: orders are binding once sealed, hidden until
both sides commit, revealed simultaneously, and the transcript is immutable once committed to base layer.
What it does not yet do: resolve gameplay. Round resolution (movement, broadsides, interception,
weather-priced settlement) is deterministic given the seeded map and both order sets and currently
executes client-side; the practice-mode client is not yet wired to seal its orders through this program.
That wiring — plus the reef-signer service — is the next milestone and lives on
`feat/ephemeral-match-sessions`.

## Competitive privacy architecture (the remainder, still proposed)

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
