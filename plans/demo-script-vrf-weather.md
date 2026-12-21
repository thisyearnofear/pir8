# PIR8 walkthrough — Living Treasure Sea

**This is the walkthrough for the current build, not a recording.** It
describes Captain's Gambit — the five-round paired-orders encounter **Set
Sail** deals at `/` — and the scripted Battle of Blackwater introduction
behind the harbor menu. See
[VISION.md](../docs/VISION.md) and
[MAGICBLOCK_INTEGRATION.md](../docs/MAGICBLOCK_INTEGRATION.md).
For the audio side, see [sound and playback checks](sound-design.md) — separate local QA captures.

## Captain's Gambit — five rounds, paired orders

| Round | Beat | On screen |
| --- | --- | --- |
| Open | The living harbor | Choose **Set Sail** at `/`. No wallet, no sign-in. |
| R1 | Seal both orders | The sloop is already selected: its order targets are marked on the chart. Tap a marked port or wreck — or pick an order in the console — then the frigate's chip and its order. Trade winds pay 8g per port this round; the console shows next round's storm before you commit. |
| Reveal | Both plans resolve together | **Confirm orders** reveals Reef's sealed plan with yours. Ships glide, broadsides fire in closeup, contested routes bounce. The receipt names what each route paid — or what an interception denied. |
| R2–R3 | The storm | Port income drops 8g to 2g while the wreck still pays 10g once. The decision you made under trade winds is re-priced in front of you. |
| R4–R5 | The calm clears | Ports recover to 6g. Protect a lead or gamble on a raid — Reef reads the same sea. |
| Close | The verdict | Real scores, the decisive round named from the receipts ("Turning point: Round 2 turned when…"), the per-round ledger. **Battle again** deals a fresh seed; **Copy challenge** pins the exact deal — same chart, same rival dice — into a link; **Return to harbor** exits. |

Orders are **sealed simultaneously**: Reef commits before yours are known,
and nothing is written on-chain — scripted practice is labelled as such in
the console. The challenge link reproduces one exact deal; it is a shared
what-if, never a ranked result.

## Battle of Blackwater — the scripted introduction

Behind the harbor menu, the four scripted rounds of Blackwater remain as
the guided first encounter: fire the opening broadside, choose port or
wreck under the storm, claim, and hold. The reef guards the wreck on the
canonical chart. Orders in scripted practice are **public by design** — the
ledger and intercept tooltips say so.

## Inspect a separate live draw — then sail it

Open the logbook's **Devnet evidence (separate from practice)** link. The default `/proof` receipt is for active Voyage game `808343884`, not the practice chart. Open the setup/request at slot `535588565`, then the authenticated callback at `535588568` (`Weather queued for next round: Calm for 5 rounds`). Follow the first wrap at `535588588` and second wrap at `535588592` (`rate=6`). This verifies the deployed oracle forecast, activation and settlement-rate path. It still does not verify a positive payout — no route had been claimed — and it never verifies the scripted storms.

**Sail this forecast** returns to the gambit under the recorded conditions — round one clear at the base 5g per port, then calm at 6g for the remaining rounds. It is a local what-if on a finalized devnet receipt: the console labels it a recorded forecast and nothing new is written on-chain.

Earlier Casual game `808343882` remains useful as the first simple callback proof: request at slot `535557172`, delivery at `535557175`, `Weather settled: Calm for 4 turns`.



## Archive note

- `/blitz` now redirects to `/?voyage=blackwater` — the encounter runs inside
  the normal match lifecycle as scripted practice with four rounds and a
  closing round ledger. To review locally: start the dev server, open `/`,
  choose the **Battle of Blackwater** (canonical chart) or the **Daily
  Storm** (today's UTC chart) — no wallet needed. `/?voyage=blackwater&day=YYYY-MM-DD` replays
  any dated chart.
- The original `/blitz` recording shows the earlier November 27 devnet
  request; a later build linked the December 20 Blitz request. Neither of
  those two transactions is a verified oracle callback. The verified pair is
  the separate December 21 game described above.
- This script makes no result claim: a recorded practice run shows the
  decision loop, not a verified outcome against other scores.
