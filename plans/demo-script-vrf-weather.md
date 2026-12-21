# PIR8 walkthrough — Living Treasure Sea

**This is the walkthrough for the current build, not a recording.** It
describes the four scripted rounds of the Battle of Blackwater at `/` as the
integrated match plays them. See
[VISION.md](../docs/VISION.md) and
[MAGICBLOCK_INTEGRATION.md](../docs/MAGICBLOCK_INTEGRATION.md).
For the audio side, see [sound and playback checks](sound-design.md) — separate local QA captures.

## Four-round walkthrough (works without sound)

| Round | Beat | On screen |
| --- | --- | --- |
| Open | Battle of Blackwater | Choose **Battle of Blackwater** at `/`. No wallet required. |
| R1 | Fire broadside | Tide's frigate sinks Reef's picket sloop. Trade winds pay 8g per port. |
| R2 | Port drops from 8g to 2g | Preview the port (4g over two payouts, 2g if blocked) or the wreck (10g once, 0g if intercepted) on the chart, then confirm the sail. |
| R3 | Claim | Claim the route. On the canonical chart Reef guards the wreck. The receipt shows the 10g denial or the port's first 2g payout. |
| R4 | Hold | Choose **Hold for income**. Tide loses 26 to 28 via the intercepted wreck, or wins 30 to 28 via the port. |
| Close | Victory screen | Real scores and verdict or honest draw; the four-round receipt log expands on demand. **Battle again** redeals the same day's chart; **Return to harbor** exits practice; the share link replays the same chart publicly. |

Orders in scripted practice are **public by design** — the ledger and the
intercept tooltips say so. This is not sealed-order play; ranked commitment
schemes remain future work.

## Inspect a separate live draw

Open the logbook's **Devnet evidence (separate from practice)** link. The default `/proof` receipt is for active Voyage game `808343884`, not the practice chart. Open the setup/request at slot `535588565`, then the authenticated callback at `535588568` (`Weather queued for next round: Calm for 5 rounds`). Follow the first wrap at `535588588` and second wrap at `535588592` (`rate=6`). This verifies the deployed oracle forecast, activation and settlement-rate path. It still does not verify a positive payout — no route had been claimed — and it never verifies the scripted Blackwater storm.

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
