# 🏴‍☠️ PIR8

> **Strategic fleet warfare meets privacy-oriented blockchain technology**

**✅ LIVE ON DEVNET**: `2TZwkCc8ffz7NGWYF3koXyRm75DHq9VL9kvHxXZu8kLy`

Command a fleet on a living sea. **Set Sail** deals Captain's Gambit — a five-round paired-orders encounter against a rival captain: seal each ship's order, reveal both plans together, and finish with the most gold while weather reprices every route. No wallet, no tutorial pages. [The Living Treasure Sea](./docs/VISION.md) is the wider plan for weather, trade and hidden orders in that same game.

[![Solana](https://img.shields.io/badge/Solana-Devnet-9945FF)](https://solana.com)
[![Next.js](https://img.shields.io/badge/Next.js-16-black)](https://nextjs.org)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.3-blue)](https://www.typescriptlang.org)
[![Anchor](https://img.shields.io/badge/Anchor-0.32.1-purple)](https://www.anchor-lang.com)
[![Monolith Hackathon](https://img.shields.io/badge/Monolith-Hackathon-orange)](https://devpost.com)

---

## 🎮 What is PIR8?

PIR8 is a **skill-based strategic naval warfare game** where players command pirate fleets across a 10x10 battle map to claim territories, control resources, and eliminate enemy ships. Unlike traditional Web3 games, PIR8 emphasizes **70% strategic skill, 30% tactical luck**, with multiple layers of depth:

- **Fleet Management**: Build and position ships strategically (Sloop, Frigate, Galleon, Flagship)
- **Territorial Control**: Claim ports, islands, and treasure sites for passive resource generation
- **Resource Economics**: Gold, crew, supplies, and cannons drive strategic decision-making
- **Combat Tactics**: Attack range, damage calculations, and defensive positioning matter
- **Weather Systems**: Weather reprices port gold each round — calm and trade winds enrich harbors, storms starve them

### Tournament Model

The target competitive model is **multi-stage tournaments** with transparent stakes and rewards:
- 50-400 players per tournament
- Performance-based token distribution
- Liquidity-backed rewards as a design goal, subject to implementation and jurisdiction review
- Seasonal championships with escalating prizes

### Entertainment Finance / MagicBlock Fit

The planned trade-off is a port that pays every round versus a wreck that pays once. Weather changes which is worth more; an enemy frigate can intercept either route. These rules belong in regular play, with Blackwater as a shared starting position. [Implementation plan](./plans/living-treasure-sea.md). MagicBlock is a possible execution layer for two specific mechanics:

- **Verifiable randomness** for weather, hazards, and combat variance
- **Ephemeral Rollup match sessions** for low-friction, gasless in-match actions

**Live devnet evidence:** [PIR8 requested weather](https://explorer.solana.com/tx/3BHH1K8LDTyvw9XinieAbQQUSchCCxT2WDUC332tdjRehaHbnf6mwWnH2pZaJKMYP9imrFGszM23LkZrbNfw8G7X?cluster=devnet) for Casual game `808343882`, and [MagicBlock called PIR8 back](https://explorer.solana.com/tx/5KzhdiyuAq1x3pua47WgD91Hi4TQJBJ1kd5ehJGEqrg71Vm8BVDskHUxDrhSDSgdVr5mtNU8VQpe4C5eygoaXjHz?cluster=devnet) three slots later: **Calm for 4 turns**. The upgraded Voyage program is also deployed: active Voyage game `808343884` [requested weather](https://explorer.solana.com/tx/292Pzygp9tGgsLcbaWam71vXQeyppiEABwfzrnWnnKCKSWpL2Fw9QN7PaQYQaLsXi1PaZh6vGQMjebRdMcarf4FG?cluster=devnet), the [oracle callback](https://explorer.solana.com/tx/pp5GRRndoQan1HwXi26p5dp9F3BHzhyjtSVGvhLFpAWa8RActvCF4EotCyHb9fEGXbRnWfPLxDSzSH8pZpyoMCn?cluster=devnet) queued **Calm for 5 rounds**, and the [second round wrap](https://explorer.solana.com/tx/5vAhBd8WMGKA7iWShRJ1rrRuuZa35tPzLPpSp1nGsCAZ1uqaS9kKCwxuUpDhsMaCEWkmAWt7aUEoq3oSWVj4Tot1?cluster=devnet) settled at the oracle-priced **6 gold/port** rate. Inspect requests in `/proof` without a wallet. Blackwater remains scripted practice, intercept orders are public, Ephemeral Rollups remain a design, and this proof game's settlement paid 0 because no route had been claimed. [Verification instructions](./docs/MAGICBLOCK_INTEGRATION.md).

---

## 🚀 Quick Start

```bash
# Install dependencies
pnpm install

# Set up environment
cp .env.local.example .env.local
# Add your Helius RPC URL

# Run development server
pnpm run dev
```

Open [the game](http://localhost:3000/) and choose **Set Sail** for Captain's Gambit, **Daily Storm**, **Watch a Battle** or use the harbor menu for the scripted Blackwater introduction, ordinary practice and wallet modes. Practice needs no wallet. Connect a devnet wallet only for on-chain play. [Inspect program evidence](http://localhost:3000/proof) independently of the match.

**Full setup guide**: [docs/GETTING_STARTED.md](./docs/GETTING_STARTED.md)

---

## ✨ Key Features

### Game Engine & AI ✅
- ✅ **10x10 Strategic Map** - Territory generation with island/port/treasure placement
- ✅ **Fleet System** - 4 ship types with distinct stats (speed, attack, defense, health)
- ✅ **Movement System** - Grid-consistent Chebyshev distance, anti-backtrack AI movement
- ✅ **Combat System** - Deterministic damage calculation with seeded RNG support
- ✅ **Territory Control** - Claim ports, islands, and treasures
- ✅ **Resource Economy** - Collect resources from controlled territories
- ✅ **Ship Building** - Build new ships at controlled ports
- ✅ **Victory Conditions** - Fleet dominance, territory control, economic victory
- ✅ **AI Opponents** - Four difficulty tiers (novice → admiral) with tuned attack/claim/move heuristics
- ✅ **Seeded Balance Tests** - All 10 simulation balance assertions pass; duel length, attack frequency, and win-rate targets met

### Challenge & Competitive Loop ✅
- ✅ **Challenge Lifecycle** - Open → accepted → started → completed/expired with durable records
- ✅ **On-Chain Join Transaction** - `buildJoinTransaction` wired to Solana devnet program
- ✅ **Shadow Skirmish / Watch Flow** - Spectator and referrer attribution paths
- ✅ **Captain Profiles** - Win/loss stats, win-rate, streaks, and rank derived from match history
- ✅ **Competitive Snapshot** - Live leaderboard data from `computeCaptainProfiles()`
- ✅ **Real-Time Updates** - Helius WebSocket monitoring integration
- ✅ **Multi-Wallet Support** - Phantom, Solflare, Backpack via Wallet Adapter
- ✅ **MagicBlock VRF Weather (devnet live)** - `request_weather_randomness` / `callback_weather_randomness` + per-game `WeatherState` PDA in the game program (`2TZwkCc8ffz7NGWYF3koXyRm75DHq9VL9kvHxXZu8kLy`); [one finalized request and authenticated callback](./docs/MAGICBLOCK_INTEGRATION.md).

### Presentation & Accessibility ✅
- ✅ **Accessible Map** - Every cell has `aria-label`, keyboard navigation, and tactical descriptions; the DOM grid remains the authoritative interaction layer
- ✅ **Living Harbor & Strategic Chart** - Procedural Three.js harbor and angled gameplay views, shared ship models, ambient swell, wakes and a skippable broadside closeup; tactical overhead and reduced-motion modes remain available
- ✅ **Storm-Front Choreography** - A confirmed storm sweeps across the open sea as route income changes from 8g to 2g per port in the scripted Blackwater practice encounter
- ✅ **Receipt-Driven Settlement Effects** - Port capture, salvage and interceptions animate from confirmed round results rather than predicted outcomes
- ✅ **Replay Infrastructure** - Battle moment capture and `/api/moments` endpoints

---

## 🎯 Game Mechanics

### Core Gameplay

**Objective**: Command your pirate fleet to control 60%+ of valuable territories or achieve fleet dominance

**Turn Structure**:
1. **Movement Phase**: Move ships within their speed range
2. **Action Phase**: Attack enemy ships, claim territories, or build new vessels
3. **Resource Phase**: Collect gold/supplies from controlled territories
4. **Weather Phase**: Adapt to changing conditions affecting your fleet
5. **End Turn**: Pass to next player

**Strategic Elements**:
- ⚓ **Ports**: weather-priced gold plus 2 crew, paid automatically each round (new matches); legacy chain accounts keep manual `collect_resources` at a flat 5, and older practice saves resume on their original rules
- 🏝️ **Islands**: 3 supplies per payout
- 💰 **Treasure Sites**: one-time 10 gold salvage in new matches — consumed when resolved, even if intercepted; legacy games keep 10 gold per collection
- 🌊 **Water**: Safe passage for ship movement
- ⛈️ **Storms**: Damage ships, reduce movement
- 🪨 **Reefs**: Hidden hazards that damage ships
- 🌀 **Whirlpools**: Deadly traps for unwary captains

**Ship Types**:
- ⛵ **Sloop**: Fast scout (Speed 3, 100 HP, 500 gold)
- 🚢 **Frigate**: Balanced warship (Speed 2, 200 HP, 1200 gold)
- 🛳️ **Galleon**: Heavy battleship (Speed 1, 350 HP, 2500 gold)
- 🚤 **Flagship**: Ultimate vessel (Speed 1, 500 HP, 5000 gold)

### Strategic Warfare

**Fleet Management**:
- Build and upgrade ships from controlled ports
- Balance speed, firepower, and resource capacity
- Deploy fleets strategically across the 10x10 battlefield

**Weather Effects** — port gold per port while active:

| Weather | Gold per port |
| --- | --- |
| None / expired | 5 |
| Calm | 6 |
| Trade winds | 8 |
| Storm | 2 |
| Fog | 4 |

Crew yield is unchanged (2 per port). In new matches — practice, the
Blackwater scenario, and the local `Voyage` game mode — income lands
automatically once per full round, enemy frigates can post a public
`intercept_route` order that denies a route's gold, and each captain gets a
per-round receipt. Legacy accounts keep explicit `collect_resources` at the
flat rate. Weather does not grant tradable assets and makes no movement
claims.

**Victory Conditions**:
- **Fleet Dominance**: Control 65% of total naval power
- **Territory Control**: Own 50% of valuable territories
- **Economic Victory**: Accumulate 10,000+ resource value

**Resource Economy**:
- 💰 **Gold**: Primary currency for ship building
- 👥 **Crew**: Manpower for ships and ports
- 🎯 **Cannons**: Combat equipment and ship armament
- 📦 **Supplies**: Essential for fleet maintenance

---

## 🏆 Tournament Economics

### Economic model status

Tournament economics are still a design surface, not a finalized or audited monetary system. An older draft mixed token-supply percentages with SOL prize-pool backing and did not sum to 100%, so it should not be reused as-is.

Before any real-value tournament, the project needs an explicit published split for:

- gross player entries;
- winner and performance rewards;
- liquidity/treasury backing;
- platform or harbor fees;
- refunds, cancellations, and abandoned matches.

Current development and demonstrations should use Solana devnet/test value only. Real-money prize, gaming, custody, and jurisdiction requirements are not solved by the current contracts.

### Design goals

1. **Transparent accounting**: prize and fee allocation is published before entry
2. **Broad participation**: rewards are not limited to a single winner
3. **Skill-weighted outcomes**: performance matters more than wallet size
4. **Sustainable operations**: fees and treasury usage are explicit
5. **Community formation**: tournaments create repeatable competition and spectator interest

---

## 🛠️ Tech Stack

### Blockchain
- **Solana**: Low-latency confirmation and low transaction fees
- **Anchor Framework 0.32.1**: Type-safe smart contracts in Rust
- **Helius**: Enhanced RPC, real-time WebSocket monitoring
- **Session Keys**: Ephemeral delegated keys for lower-friction, pseudonymous gameplay (using the AgentRegistry delegate pattern)

### Frontend
- **Next.js 16**: React framework with App Router
- **TypeScript**: Type-safe development
- **Tailwind CSS**: Utility-first styling
- **three.js**: Single-canvas chart-table rendering (no scene-graph framework)
- **Solana Wallet Adapter**: Multi-wallet support

### Infrastructure
- **Vercel**: Frontend hosting
- **Helius WebSocket**: Real-time game updates

---

## 📚 Documentation

| Document | Description |
|----------|-------------|
| [docs/GETTING_STARTED.md](./docs/GETTING_STARTED.md) | Installation, setup, and quick start |
| [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) | System architecture and technical details |
| [docs/DEVELOPMENT.md](./docs/DEVELOPMENT.md) | Development workflow and contributing |
| [docs/VISION.md](./docs/VISION.md) | Project vision and roadmap |
| [docs/MAGICBLOCK_INTEGRATION.md](./docs/MAGICBLOCK_INTEGRATION.md) | Finalized devnet weather request and callback; ER match sessions designed-only |
| [docs/BYTE_MANIFEST.md](./docs/BYTE_MANIFEST.md) | Byte track upload doc: practice-skirmish API spec for machine play |
| [docs/DEV3PACK_HACKATHON.md](./docs/DEV3PACK_HACKATHON.md) | Time-boxed Dev3pack submission assessment, live URL, track fit, and readiness gate |
| [plans/practice-mode-privacy-design.md](./plans/practice-mode-privacy-design.md) | Practice-mode privacy education design |

---

## 🧪 Development

### Smart Contracts

```bash
# Check program configuration before building
pnpm run anchor:check-program

# Build/test when the Anchor program source is present
anchor build
anchor test

# Use the repository deployment workflow
pnpm run anchor:deploy-program
```


### Testing

```bash
# Type checking
pnpm run typecheck

# Linting
pnpm run lint

# Integration tests
pnpm test

# Cabin design contract (45 protected surfaces, also runs on staged components)
pnpm check-contract
```

> `tests/core-game-loop.test.ts` needs a local validator (`anchor test` sets
> `ANCHOR_PROVIDER_URL`); without it the 7 on-chain cases skip and unit runs
> stay green.

---

## ⏱️ Try it in 30 seconds (no wallet)

1. Open https://pir8app.netlify.app/ and choose **Set Sail** — no wallet, no signature.
2. Fire the opening broadside, watch the storm cross the chart, preview the
   port and wreck, then decide where to sail. The Battle of Blackwater and
   Daily Storm are scripted practice.
3. Choose **Watch a Battle** for a machine opponent, or use the harbor menu
   for ordinary skirmishes, wallets and competitive modes.
4. Machine players: `POST /api/byte/start` → play via `/api/byte/action` →
   spectate at `/watch/[runId]` (see `docs/BYTE_MANIFEST.md`). Byte runs are
   persisted durably (Netlify Blobs). Retry-safe with `idempotencyKey` /
   `expectedMoves`; prove the chain with `pnpm smoke:byte`.
5. On-chain proof: `/proof` inspects the finalized MagicBlock weather request
   and authenticated callback live, without a wallet, and separates them from
   scripted practice.

## 🎯 Current Status

### December 2026: living miniature sea and verified weather

- **Game experience:** the website-style landing page is now a procedural
  living harbor. Blackwater, Daily Storm and ordinary practice use the same
  chart-table interaction layer; strategic and cinematic camera modes are
  available without removing the accessible overhead chart.
- **Weather choreography:** a confirmed storm moves across the archipelago,
  changes the sea, heeled hulls and route economics, while receipt-driven
  settlement effects distinguish capture, salvage and interception.
- **Verified MagicBlock evidence:** the upgraded canonical program is live on
  devnet (upgrade slot `535578595`; ELF SHA-256
  `95742d79384866830e1aaa96c411981caa495188d1d5157ce55dd0f5c2f1539e`). Active
  Voyage game `808343884` received an authenticated oracle callback that
  queued Calm for five rounds; the next wrap activated it, and the following
  wrap's settlement logs used the oracle-priced 6 gold/port rate. The `/proof`
  page performs request-specific inspection rather than treating tracker
  counters as proof. The proof game owned no routes, so a positive
  oracle-priced payout remains the next chain evidence milestone; Blackwater
  remains scripted practice.
- **Verification:** TypeScript, production builds and the 45-surface design
  contract passed in private Daytona environments. The full application unit
  suite passed 268 tests during this work; focused storm/Blackwater checks
  passed 17/17 and weather-receipt fixtures passed 18/18. Desktop/mobile
  gameplay recordings and proof-page captures were inspected. Physical-device
  Safari, audio and thermal behavior remain unverified.
- **Production deployment:** `https://pir8app.netlify.app` was rebuilt and
  redeployed on December 21 (deploy `6b2970c00b04afea976f2f0d`). `/proof`
  now defaults to the active-Voyage oracle receipt. Remote smoke returned
  HTTP 200 for `/`, `/proof`, `/blitz`, `/actions.json` and the IDL; the
  Byte smoke passed 7/7 against production.
- **Byte track:** machine-playable practice-skirmish API plus spectator
  links remains documented in `docs/BYTE_MANIFEST.md` and `docs/BYTE_SMOKE.md`.

### November 2026 documentation refresh

**✅ Deployed to Solana Devnet:**
- **Program ID**: `2TZwkCc8ffz7NGWYF3koXyRm75DHq9VL9kvHxXZu8kLy`
- **Anchor**: 0.32.1 / Solana CLI 3.x
- **IDL instructions**: full game lifecycle + session-key delegate instructions
- **Frontend**: transaction builders consume the checked-in IDL and canonical program ID

**Documented capabilities:**
- Connect wallet → create lobby → join game
- "Play Privately" toggle: generates an ephemeral session key and delegates through AgentRegistry so routine gameplay actions do not require the main wallet
- Real-time updates via Helius WebSocket
- Multi-wallet support (Phantom, Solflare, Backpack)

**Current priority:** [Integrate weather, trade and interception into ordinary matches](./plans/living-treasure-sea.md). The authenticated forecast/activation/rate path is now live on devnet; the next chain evidence milestone is a positive claimed-route payout priced by that forecast, followed by hidden orders and independent score validation before competitive rollout.

**See [docs/VISION.md](./docs/VISION.md) for the current roadmap**

---

## 🌟 Why PIR8?

### Problems We Solve

❌ **Web3 Gaming Issues**:
- Pay-to-win dominance
- Unsustainable token economics
- Luck-based gameplay
- Transparent gameplay information leakage
- Poor UX

✅ **Our Solutions**:
- Skill-based competition
- Transparently backed tournament incentives
- Strategic depth (70% skill / 30% luck)
- Pseudonymous session-key delegation (no server signing required)
- Solana speed + familiar UI

### Competitive Advantages

1. **Distinctive privacy-oriented tactical game design**
2. **Tournament model inspired by proven competitive formats**
3. **Sustainable economics as a design constraint**
4. **Working devnet prototype**
5. **Community-Driven** (tournaments build organic growth)

---

## 🤝 Contributing

We welcome contributions! Here's how to get started:

1. **Fork the repository**
2. **Create a feature branch** (`git checkout -b feature/amazing-feature`)
3. **Commit your changes** (`git commit -m 'Add amazing feature'`)
4. **Push to branch** (`git push origin feature/amazing-feature`)
5. **Open a Pull Request**

**See [GETTING_STARTED.md](./docs/GETTING_STARTED.md) for development workflow**

---

## 📄 License

This project is licensed under the MIT License - see [LICENSE](./License.txt) for details.

---

## 🔗 Links

- **Website**: [pir8app.netlify.app](https://pir8app.netlify.app/)
- **GitHub**: [github.com/thisyearnofear/pir8](https://github.com/thisyearnofear/pir8)
- **Twitter**: [@pir8_game](https://twitter.com/pir8_game)
- **Discord**: Coming soon

---

## 🙏 Acknowledgments

- Original Pirate Game concept
- Solana ecosystem and developer tools
- Helius for enhanced RPC infrastructure
- Zero-knowledge proof research for privacy inspiration
- Anchor framework team

---

**Built with ⚡ Solana, 🔥 Helius, 🔑 session keys, and 🏴‍☠️ pirate spirit**

*Join the crew. Master the seas. Earn real treasure.*
