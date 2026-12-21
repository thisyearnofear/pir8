# PIR8: The Living Treasure Sea

Command a fleet. Read the weather. Outwit the other captain.

A storm is closing Port Royal. You can send a sloop to the wreck for ten gold or hold a port that will pay only four over the next two rounds. Reef knows the wreck is valuable. Where will they send their frigate?

That is the decision we want a new captain to face within a minute of taking the helm. Weather changes what the routes are worth. Hidden orders make the obvious route dangerous. A replay lets another captain try the same position.

## One game, one chart table

The [living miniature sea](../plans/miniature-sea.md) plan governs how this plays moment to moment.

This is the product direction, not a list of shipped features. Open `/` and take command. A first voyage teaches the real rules through contextual hints. A regular skirmish, a daily challenge and a competitive match use the same chart, fleet controls, order vocabulary, economy and logbook. They differ in starting conditions, opponent and who validates the outcome. There is no separate competition game.

- **Command.** Select a ship, draw a route in ink, preview its risk and seal an order. Both captains plan against the same forecast without seeing the other's orders.
- **Intelligence.** The brass barometer shows weather and remaining rounds. The ledger shows the port rate, cargo at risk and projected return if intercepted. Keep unknowns unknown.
- **Engagement.** Watch miniature hulls turn broadside, wakes cross, and flags change hands. A cannon hit and the ledger entry tell the same story. Keep longer camera moves skippable and out of live input. The flat chart, keyboard, touch and reduced motion must offer the same decisions.
- **Spectate.** Follow public territory, fleet and income changes. Never reveal a plan to a spectator before opponents can see it.
- **Challenge.** Share the moment before the ambush. A friend plays from the same permitted position, then compares their route with yours. A replay shows what happened; a challenge asks what you would do.

## The Daily Storm

**Battle of Blackwater** is the first named encounter. It is a starting position in PIR8, not a new client or a permanent three-button tutorial. Its mechanics must also appear in ordinary skirmishes. Each day's chart fixes the rules version, initial fleets, board, weather sequence and rival policy so captains can compare decisions. Playing needs no wallet. A ranked score needs authoritative validation. Practice, verified weather and verified results are different claims.

## What belongs to a captain

Gold, cargo, crew and territory are in-match resources. Skill and information, not wallet balance, decide who wins. The 70/30 skill-to-luck split is a design intention, not a measured result. Scouting, deception, ambushes and control of productive routes are the core of play. Session keys reduce signing friction; they do not make orders private or wallets anonymous.

Longer term, a captain could keep a **Voyage Chart** of a decisive battle: routes, discoveries, storms, the result and links to the underlying receipts. Ships could carry their service history and cosmetic distinctions without selling combat advantages. A wallet-owned collectible is optional, never the ticket to play. Treat editable traits as presentation, not proof. No token launch, trading, entry fee or prize is needed for the core loop.

## Delivery order

1. **Integrate the economy.** Bring route forecasts, interception and a clear end-of-round account into normal play. Test the same decision under two forecasts.
2. **Make decisions replayable.** Ship Blackwater through the main game, daily challenges, playable shared positions and a public spectator view. Test human and agent captains against identical rules.
3. **Prove competitive play.** Verify the oracle callback and payout path, then validate confidential simultaneous orders, scoped sessions, round deadlines and durable results before offering ranked play.
4. **Grow the world.** Explore autonomous convoys, seasonal leagues, creator charts, tournaments and optional voyage collectibles after the match loop works.

See the [integration plan](../plans/living-treasure-sea.md), [architecture](ARCHITECTURE.md), [MagicBlock evidence](MAGICBLOCK_INTEGRATION.md) and [development workflow](DEVELOPMENT.md).

## Economic Model

Tournament economics are not finalized. An older draft mixed token-supply percentages with SOL pool backing and did not sum to 100%; treat that draft as deprecated rather than as a usable model.

Any future real-value tournament must publish, before entry:

- gross entry amount and recipient account;
- exact winner/performance reward split;
- liquidity or treasury backing policy;
- platform/harbor fee;
- cancellation, refund, and abandoned-match behavior;
- jurisdiction and eligibility constraints.

Design goals:

1. **Transparent accounting** — players can inspect where value goes
2. **Broad participation** — rewards are not concentrated only in first place
3. **Skill-weighted outcomes** — competitive performance matters more than wallet size
4. **Sustainable operations** — fees and treasury policy cover infrastructure without hidden emissions
5. **Community formation** — repeated tournaments create spectators, rivals, and returning players

Possible revenue streams, after the core loop is proven:

1. clearly disclosed tournament fees;
2. premium analytics or coaching tools;
3. sponsorships for devnet/test competitions;
4. creator tools and revenue share;
5. collectible achievement badges.

## Success Metrics

The older dated targets in this document were planning assumptions, not verified outcomes. Current success should be measured with evidence that can be inspected:

### Foundation quality

- Canonical devnet program and IDL are consistent across repository configuration
- Challenge creation/join flow can be demonstrated end-to-end
- A complete practice or competitive match can be replayed
- Core typecheck/lint/test gates pass

### Competitive loop validation

- 10+ complete test matches with recorded outcomes
- 3+ independent wallets or testers completing the loop
- At least one shareable challenge or replay artifact per match
- Measured drop-off points in onboarding and wallet signature flow

### Verifiable-infrastructure validation

- Require a matching authenticated callback and a single recorded economic effect before claiming verified weather. A request or manual debug settlement is insufficient.
- No claims of implemented ER without corresponding transaction evidence
- Clear separation of devnet test stakes from any future real-value tournament design

### Growth validation

- Challenge-link acceptance rate
- Replay view rate
- Return match rate within 7 days
- Spectator-to-player conversion

## Risk Mitigation

### Technical Risks
- **Smart Contract Bugs**: Extensive testing, audits before mainnet
- **Scalability**: Solana capacity is sufficient for the current match scale, but real-time UX still needs careful RPC/session design
- **Privacy Complexity**: Current session keys are not strong privacy; stronger privacy requires additional cryptographic or execution-layer design

### Market Risks
- **Player Acquisition**: Focus on crypto-native communities first
- **Competition**: Differentiate through privacy + skill depth
- **Regulation**: Privacy features designed for compliance

### Economic Risks
- **Token Value**: Liquidity pools prevent death spirals
- **Sustainability**: Platform fees cover operational costs
- **Whale Dominance**: Skill-based design limits pay-to-win

## Why We'll Win

### 1. Timing
- Web3 gaming is maturing beyond ponzis
- Privacy is becoming a competitive advantage
- Solana ecosystem is thriving

### 2. Team Execution
- Working devnet prototype rather than a concept-only pitch
- Clear roadmap with achievable milestones
- Focus on core mechanics before scaling

### 3. Community First
- Tournament model builds organic community
- Skill-based gameplay retains competitive players
- Privacy attracts users tired of transparent blockchains

### 4. Sustainable Economics
- Avoid infinite token minting as a design constraint
- Prefer revenue from explicit fees rather than opaque token emissions
- Liquidity/backing policy must be designed to reduce collapse risk
