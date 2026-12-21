# PIR8 Architecture

## System overview

PIR8 is a full-stack Solana game with a Next.js web client, shared TypeScript game logic, an Anchor program for match state and value flow, and session-key delegation for privacy-oriented gameplay.

The current canonical deployment is:

- **Program ID:** `2TZwkCc8ffz7NGWYF3koXyRm75DHq9VL9kvHxXZu8kLy`
- **Network:** Solana devnet
- **IDL:** `public/idl/pir8_game.json`
- **Anchor:** `0.32.1`

Older devnet deployments may still exist, but they are legacy artifacts and should not be used by the frontend.

## Technology stack

### On-chain and blockchain-adjacent

- Solana devnet
- Anchor `0.32.1`
- `@coral-xyz/anchor` `0.32.x`
- `@solana/web3.js`
- Helius RPC/WebSocket monitoring
- Session keys through the program's `AgentRegistry` delegate pattern

### Web application

- Next.js 16
- React 19
- TypeScript
- Tailwind CSS
- Zustand
- Solana Wallet Adapter

### Shared/mobile surfaces

- `packages/core`: shared game engine, types, validation, balance utilities
- `packages/mobile`: React Native/Expo mobile client surface

## High-level runtime flow

```text
Player action in web/mobile UI
  → local game-rule validation
  → transaction builder / Anchor client
  → wallet or session-key signature
  → Solana devnet program
  → chain account refresh + Helius/event monitoring
  → UI, replay, challenge, leaderboard state update
```

Practice mode can run locally without a wallet. On-chain competitive and challenge flows must reconcile against program state.

### Target: one match lifecycle

The [integration plan](../plans/living-treasure-sea.md) puts scenario selection before play. GameShell loads a versioned starting position (`?voyage=blackwater&day=…`); players and agents issue the same orders. The practice engine resolves locally; the competitive client submits orders and reconciles authoritative results. The chart, ledger, replay and observer views consume permitted events from that result, not independent simulations.

Local source now implements one automatic settlement per round on both sides: practice `rulesVersion: 2` games settle in `settleRoutes`, and the contract's `GameMode::Voyage` settles in `PirateGame::on_round_wrap` (public `intercept_route` orders and a queued forecast included). Legacy accounts still collect manually at the flat rate — parity claims wait on deployment and verification.

## Program architecture

The canonical Anchor source path is `programs/pir8-game`. The frontend consumes the generated IDL rather than duplicating instruction layouts manually. If the program source is absent in a local working tree, restore it before making program changes.

### Current IDL instructions

The checked-in IDL exposes these instructions:

- `create_game`
- `join_game`
- `join_game_via_delegate`
- `start_game`
- `move_ship`
- `move_ship_via_delegate`
- `attack_ship`
- `claim_territory`
- `collect_resources`
- `build_ship`
- `scan_coordinate`
- `end_turn`
- `check_and_complete_game`
- `claim_winnings`
- `reset_game`
- `activate_ghost_fleet`
- `register_agent`
- `delegate_agent_control`

### Core accounts and state

#### `PirateGame`

Represents one match. Important fields include:

- `game_id`
- `authority`
- `status` (`Waiting`, `Active`, `Completed`)
- `mode` (`Casual`, `Competitive`, `AgentArena`)
- `players`
- `current_player_index`
- `turn_number`
- `winner`
- `weather_type` and `weather_duration`
- flattened `territory_map`

#### `PlayerData`

Per-player state inside a match:

- resources: gold, crew, cannons, supplies
- fleet: ships with health, attack, defense, speed, position, and last action turn
- controlled territories
- scan charges and scanned-coordinate bookkeeping
- Ghost Fleet state
- timing/speed bonus metrics

#### `AgentRegistry`

Tracks identity/delegation metadata:

- owner wallet
- optional delegate/session key
- public profile metadata
- games played and wins
- activity timestamp

This registry is the basis for the current session-key privacy flow.

## PDA layout

The frontend derives the core program accounts in `src/lib/anchor.ts`:

- config PDA from `["config"]`
- game PDA from `["pirate_game", game_id]`
- agent registry PDA from `["agent", owner]`

Keep TypeScript PDA derivation synchronized with the program whenever seeds change.

## Frontend architecture

```text
app/
├── page.tsx                      # primary game entry
├── api/actions/challenge/        # Solana Action challenge endpoint
├── api/challenges/               # challenge APIs
├── api/competitive/              # competitive/leaderboard APIs
├── api/moments/                  # battle-moment/replay APIs
└── replay/[id]/                  # replay viewer

src/
├── components/                   # cockpit, map, onboarding, privacy, mobile UI
├── hooks/                        # game lifecycle, challenge, session key, replay, sound
├── lib/
│   ├── client/transactionBuilder # Anchor transaction construction
│   ├── engine/                   # gameplay engine helpers
│   ├── solana/                   # Solana helpers
│   ├── anchor.ts                 # program IDs and PDA derivation
│   └── privacySimulation.ts      # practice-mode privacy education
├── store/                        # Zustand state slices
└── types/                        # TypeScript domain types
```

### State management

Zustand slices coordinate UI and chain state. Chain-backed actions should follow this order:

1. local validation;
2. transaction construction;
3. explicit wallet/session-key signature;
4. submission through configured RPC;
5. refresh from chain;
6. UI update.

Do not treat a locally successful game-engine transition as proof that an on-chain transaction succeeded.

## Privacy architecture

### Implemented session-key pattern

The current privacy design uses ephemeral session keys:

1. Player generates an ephemeral keypair in the browser.
2. Main wallet calls the delegation instruction for that key.
3. Session key signs supported gameplay actions.
4. Main wallet is not required to sign every routine move.
5. Registry state links delegated identity back for controlled reward/reputation flows.

This reduces wallet friction and can provide weak operational pseudonymity, but it is not a zero-knowledge system and should not be described as one. Because the delegation transaction, registry, and match account are public, the current design does not provide strong anonymity or unlinkability. Likewise, Ghost Fleet should be treated as a gameplay/visibility abstraction unless hidden positions are actually kept out of public account data.

### Privacy as gameplay

Practice mode intentionally teaches information leakage through systems such as:

- Ghost Fleet;
- leakage-meter concepts;
- transparent-versus-private play comparison;
- bounty/replay moments.

These are product/education mechanics, not independent cryptographic privacy guarantees.

## Challenge, replay, and competitive surfaces

The repo includes API and UI surfaces for:

- challenge creation and acceptance;
- spectator/watch flows;
- battle-moment capture;
- replay persistence and replay viewing;
- captain/competitive profiles;
- leaderboard-style aggregation.

These surfaces are important to the Entertainment Finance positioning because they convert matches into watchable and shareable market events rather than isolated games.

## MagicBlock integration status

MagicBlock VRF weather is **integrated on devnet** (program `2TZwkCc8ffz7NGWYF3koXyRm75DHq9VL9kvHxXZu8kLy`); Ephemeral Rollups remain **designed, not implemented**.

Full research notes and proof links are in [MAGICBLOCK_INTEGRATION.md](./MAGICBLOCK_INTEGRATION.md).

### 1. MagicBlock VRF (live devnet request and callback)

The deployed `request_weather_randomness` / `callback_weather_randomness` pair first settled Calm for four turns on Casual game `808343882`. After the December 21 sBPFv3 upgrade, active Voyage game `808343884` received an authenticated callback that queued Calm for five rounds; the first wrap activated that forecast and the second wrap logged automatic settlement at the oracle-priced 6 gold/port rate. `WeatherControl` polls the `WeatherState` PDA but counters can include legacy manual actions. `/proof?request=<signature>` and the read-only CLI share `src/lib/server/weatherReceipt.mjs` to verify the matching finalized callback separately. The production program was built without `dev-weather-debug`; manual debug settlement is not oracle proof and is denied for Voyage.

### 2. Ephemeral Rollup match sessions (designed, not implemented)

Delegate active match state during gameplay, execute low-friction session actions, then commit/undelegate final state back to Solana.

This is architecturally deeper but significantly more invasive. If pursued, delegate active gameplay state only; keep entry-fee escrow, winner settlement, and durable reputation on base-layer Solana.

### Important framing constraint

PIR8 is turn-based. Do not claim that it inherently requires 10ms block times. The credible ER argument is gasless/low-friction session play, fewer wallet interruptions, fast UI feedback, and improved spectator responsiveness.

## Security and integrity considerations

- Validate signer authority for all state-changing instructions.
- Enforce turn order and player membership on-chain.
- Keep arithmetic bounded and checked.
- Treat frontend validation as UX only; program validation is authoritative.
- Do not expose or log private keys/session keys.
- Clearly separate devnet test value from any future real-value tournament design.

## Performance considerations

- Keep transaction construction narrow and avoid unnecessary account passing.
- Debounce high-frequency UI updates.
- Use event/WebSocket updates where available, with polling fallback.
- Keep replay/moment storage bounded.
- Measure mobile performance separately from desktop.

## Documentation invariant

When any of these change, update `README.md`, `docs/GETTING_STARTED.md`, `docs/DEVELOPMENT.md`, this file, and `.env.local.example` together:

- canonical program ID;
- Anchor/SDK versions;
- transaction scripts;
- implemented versus proposed privacy/randomness features;
- deployment network.
