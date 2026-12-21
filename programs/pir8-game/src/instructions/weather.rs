use crate::constants::*;
use crate::errors::GameError;
use crate::state::game::{Forecast, GameMode, GameStatus, PirateGame, WeatherType};
use anchor_lang::prelude::*;
use ephemeral_rollups_sdk::{
    anchor::{vrf, vrf_callback},
    vrf::{
        self,
        consts::program_identity_pubkey,
        instructions::{
            create_request_high_priority_scoped_randomness_ix_const,
            create_request_randomness_ix_const, RequestRandomnessParams,
        },
        types::SerializableAccountMeta,
    },
};

const PROGRAM_IDENTITY: Pubkey = program_identity_pubkey(&crate::ID);

/// Per-game VRF weather tracker. Separate PDA so `PirateGame` layout is untouched.
#[account]
pub struct WeatherState {
    pub game: Pubkey,
    pub pending_seed: u8,
    pub request_count: u32,
    pub fulfilled_count: u32,
}

impl WeatherState {
    pub const SPACE: usize = 8 + 32 + 1 + 4 + 4;

    /// Should this callback attempt be applied? Only the exact attempt of the
    /// live request counts: old attempts, replays of a settled request, and
    /// callbacks on finished games are all ignored.
    pub fn accepts_callback(&self, attempt: u8, status: &GameStatus) -> bool {
        self.pending_seed != 0
            && self.pending_seed == attempt
            && *status != GameStatus::Completed
    }
}

#[vrf]
#[derive(Accounts)]
pub struct RequestWeatherRandomness<'info> {
    #[account(
        mut,
        seeds = [GAME_SEED, game.game_id.to_le_bytes().as_ref()],
        bump = game.bump,
        has_one = authority,
        constraint = game.status != GameStatus::Completed @ GameError::GameNotActive,
    )]
    pub game: Account<'info, PirateGame>,
    #[account(
        init_if_needed,
        payer = authority,
        space = WeatherState::SPACE,
        seeds = [b"weather", game.key().as_ref()],
        bump
    )]
    pub weather: Account<'info, WeatherState>,
    #[account(mut)]
    pub authority: Signer<'info>,
    /// CHECK: oracle queue, constrained to known VRF queues
    #[account(
        mut,
        constraint =
            oracle_queue.key() == vrf::consts::DEFAULT_QUEUE ||
            oracle_queue.key() == vrf::consts::DEFAULT_EPHEMERAL_QUEUE
    )]
    pub oracle_queue: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[vrf_callback]
#[derive(Accounts)]
pub struct CallbackWeatherRandomness<'info> {
    #[account(mut, has_one = game)]
    pub weather: Account<'info, WeatherState>,
    #[account(mut)]
    pub game: Account<'info, PirateGame>,
}

pub fn request_weather_randomness(
    ctx: Context<RequestWeatherRandomness>,
    client_seed: u8,
    high_priority: bool,
) -> Result<()> {
    require!(client_seed != 0, GameError::InvalidWeatherSeed);
    // Weather cannot be rerolled while any duration is still on the clock.
    // Fresh matches start at duration 0, so this also blocks a second request
    // after settlement but before expiry.
    require!(
        ctx.accounts.game.weather_duration == 0,
        GameError::WeatherStillActive
    );
    // Voyage weather rides the base-layer queue only, and a parked forecast
    // means the next round is already priced — no second request until it
    // activates.
    if let GameMode::Voyage { queued, .. } = &ctx.accounts.game.mode {
        require!(
            ctx.accounts.oracle_queue.key() == vrf::consts::DEFAULT_QUEUE,
            GameError::Unauthorized
        );
        require!(queued.is_none(), GameError::WeatherStillActive);
    }
    // The callback binds to a unique, non-reusable attempt number per game
    // (1..=255), never a random seed that could repeat across retries.
    require!(
        ctx.accounts.weather.request_count < 255,
        GameError::InvalidWeatherSeed
    );
    let attempt = (ctx.accounts.weather.request_count + 1) as u8;
    let params = RequestRandomnessParams {
        payer: ctx.accounts.authority.key(),
        oracle_queue: ctx.accounts.oracle_queue.key(),
        callback_program_id: crate::ID,
        callback_discriminator:
            crate::instruction::CallbackWeatherRandomness::DISCRIMINATOR.to_vec(),
        caller_seed: [client_seed; 32],
        accounts_metas: Some(vec![
            SerializableAccountMeta {
                pubkey: ctx.accounts.weather.key(),
                is_signer: false,
                is_writable: true,
            },
            SerializableAccountMeta {
                pubkey: ctx.accounts.game.key(),
                is_signer: false,
                is_writable: true,
            },
        ]),
        callback_args: Some(vec![attempt]),
        ..Default::default()
    };
    let ix = if high_priority {
        create_request_high_priority_scoped_randomness_ix_const(params, PROGRAM_IDENTITY)
    } else {
        create_request_randomness_ix_const(params, PROGRAM_IDENTITY)
    };
    ctx.accounts
        .invoke_signed_vrf(&ctx.accounts.authority.to_account_info(), &ix)?;
    // Record attempt as pending: supersedes any prior unfulfilled request
    // so late callbacks for old seeds are ignored.
    let weather = &mut ctx.accounts.weather;
    weather.game = ctx.accounts.game.key();
    weather.pending_seed = attempt;
    weather.request_count = weather.request_count.saturating_add(1);
    msg!(
        "Weather randomness requested (attempt={}, caller_seed={})",
        attempt,
        client_seed
    );
    Ok(())
}

pub fn callback_weather_randomness(
    ctx: Context<CallbackWeatherRandomness>,
    randomness: [u8; 32],
    client_seed: u8,
) -> Result<()> {
    let weather = &mut ctx.accounts.weather;
    // Bind callback to the live attempt only: ignore late/stale fulfillments
    // from superseded retries, replays of a settled request, and finished
    // games. Idempotent: the same attempt applies once.
    if !weather.accepts_callback(client_seed, &ctx.accounts.game.status) {
        msg!(
            "stale weather callback attempt={} pending={}: ignored",
            client_seed,
            weather.pending_seed
        );
        return Ok(());
    }
    apply_weather_settlement(weather, &mut ctx.accounts.game, &randomness);
    Ok(())
}

/// DEV-ONLY demo helper: lets the game authority settle pending weather with
/// explicit randomness so the client loop can be exercised without the live
/// VRF oracle. Has no VRF signer gate — remove before any competitive use.
#[derive(Accounts)]
pub struct DebugSettleWeather<'info> {
    #[account(
        mut,
        seeds = [GAME_SEED, game.game_id.to_le_bytes().as_ref()],
        bump = game.bump,
        has_one = authority,
    )]
    pub game: Account<'info, PirateGame>,
    #[account(mut, has_one = game)]
    pub weather: Account<'info, WeatherState>,
    pub authority: Signer<'info>,
}

pub fn debug_settle_weather(
    ctx: Context<DebugSettleWeather>,
    randomness: [u8; 32],
) -> Result<()> {
    // Compiled out unless the program is built with --features dev-weather-debug.
    require!(cfg!(feature = "dev-weather-debug"), GameError::Unauthorized);
    // Debug settlement must never fabricate a Voyage forecast.
    require!(
        !ctx.accounts.game.is_voyage(),
        GameError::Unauthorized
    );
    require!(
        ctx.accounts.game.status != GameStatus::Completed,
        GameError::GameNotActive
    );
    require!(
        ctx.accounts.weather.pending_seed != 0,
        GameError::NoWeatherRequestPending
    );
    apply_weather_settlement(
        &mut ctx.accounts.weather,
        &mut ctx.accounts.game,
        &randomness,
    );
    Ok(())
}

pub(crate) fn apply_weather_settlement(
    weather: &mut WeatherState,
    game: &mut PirateGame,
    randomness: &[u8; 32],
) {
    let roll = vrf::rnd::random_u8_with_range(randomness, 1, 100);
    let weather_type = if roll <= 40 {
        WeatherType::Calm
    } else if roll <= 70 {
        WeatherType::TradeWinds
    } else if roll <= 90 {
        WeatherType::Storm
    } else {
        WeatherType::Fog
    };
    let duration = 2 + randomness[0] % 4;
    if game.status == GameStatus::Active && game.is_voyage() {
        // A Voyage never reprices the round in flight: the authenticated
        // forecast waits for the next wrap, after the outgoing settlement.
        if let GameMode::Voyage { queued, .. } = &mut game.mode {
            msg!("Weather queued for next round: {:?} for {} rounds", weather_type, duration);
            *queued = Some(Forecast { weather_type, duration });
        }
    } else {
        game.weather_type = weather_type;
        game.weather_duration = duration;
        msg!("Weather settled: {:?} for {} rounds", game.weather_type, game.weather_duration);
    }
    weather.pending_seed = 0;
    weather.fulfilled_count = weather.fulfilled_count.saturating_add(1);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn weather(pending_seed: u8) -> WeatherState {
        WeatherState {
            game: Pubkey::new_unique(),
            pending_seed,
            request_count: 1,
            fulfilled_count: 0,
        }
    }

    #[test]
    fn accepts_only_the_live_attempt() {
        let w = weather(2);
        assert!(w.accepts_callback(2, &GameStatus::Active));
        // Older attempt from a superseded retry is rejected.
        assert!(!w.accepts_callback(1, &GameStatus::Active));
        // A later attempt that was never requested is rejected.
        assert!(!w.accepts_callback(3, &GameStatus::Active));
    }

    #[test]
    fn settled_request_cannot_be_replayed() {
        // After settlement pending_seed is cleared to 0.
        let w = weather(0);
        assert!(!w.accepts_callback(1, &GameStatus::Active));
        assert!(!w.accepts_callback(0, &GameStatus::Active));
    }

    #[test]
    fn finished_game_ignores_callback() {
        let w = weather(2);
        assert!(!w.accepts_callback(2, &GameStatus::Completed));
        assert!(w.accepts_callback(2, &GameStatus::Waiting));
    }

    // ====================================================================
    // VOYAGE SETTLEMENT ROUTING
    // ====================================================================

    fn voyage_game(status: GameStatus) -> PirateGame {
        use crate::state::map::{TerritoryCell, TerritoryCellType};
        use crate::state::player::{PlayerData, Resources, ShipData, ShipType};
        let p1 = Pubkey::new_unique();
        let p2 = Pubkey::new_unique();
        let ship = |id: &str| ShipData {
            id: id.to_string(),
            ship_type: ShipType::Frigate,
            health: 100,
            max_health: 100,
            attack: 40,
            defense: 25,
            speed: 2,
            position_x: 2,
            position_y: 2,
            last_action_turn: 0,
        };
        let player = |pk: Pubkey, id: &str| PlayerData {
            pubkey: pk,
            resources: Resources::default(),
            ships: vec![ship(id)],
            controlled_territories: Vec::new(),
            total_score: 0,
            is_active: true,
            scan_charges: 3,
            scanned_coordinates: Vec::new(),
            is_ghost_fleet: false,
            ghost_fleet_turns_remaining: 0,
            total_ghosts_activated: 0,
            speed_bonus_accumulated: 0,
            average_decision_time_ms: 0,
            total_moves: 0,
        };
        let mut territory_map = vec![
            TerritoryCell {
                cell_type: TerritoryCellType::Water,
                owner: None
            };
            MAP_SIZE * MAP_SIZE
        ];
        territory_map[0] = TerritoryCell {
            cell_type: TerritoryCellType::Port,
            owner: Some(p1),
        };
        territory_map[MAP_SIZE] = TerritoryCell {
            cell_type: TerritoryCellType::Treasure,
            owner: Some(p1),
        };
        PirateGame {
            game_id: 7,
            authority: p1,
            status,
            mode: GameMode::Voyage {
                intercepts: [0; 4],
                queued: None,
            },
            player_count: 2,
            current_player_index: 0,
            turn_number: 1,
            created_at: 0,
            started_at: Some(0),
            completed_at: None,
            winner: None,
            weather_type: WeatherType::Calm,
            weather_duration: 0,
            bump: 255,
            players: vec![player(p1, "f1"), player(p2, "f2")],
            territory_map,
        }
    }

    #[test]
    fn voyage_callback_queues_until_the_wrap() {
        let mut game = voyage_game(GameStatus::Active);
        let mut tracker = weather(1);
        // The callback lands mid-round: the round in flight keeps its
        // flat rate, the authenticated forecast parks for the next one.
        let randomness = [90u8; 32];
        apply_weather_settlement(&mut tracker, &mut game, &randomness);
        assert_eq!(game.weather_type, WeatherType::Calm);
        assert_eq!(game.weather_duration, 0);
        assert_eq!(game.port_gold(), 5);
        assert_eq!(tracker.fulfilled_count, 1);
        let queued_duration = if let GameMode::Voyage { queued, .. } = &game.mode {
            let q = queued.as_ref().expect("forecast parked");
            assert!((2..=5).contains(&q.duration));
            q.duration
        } else {
            panic!("expected Voyage mode");
        };
        // Wrap: pay at the outgoing flat rate, then promote the queue.
        game.advance_turn();
        game.advance_turn();
        assert_eq!(game.players[0].resources.gold, 5 + 10);
        assert_eq!(game.weather_duration, queued_duration);
        if let GameMode::Voyage { queued, .. } = &game.mode {
            assert!(queued.is_none());
        }
    }

    #[test]
    fn voyage_waiting_settles_immediately() {
        let mut game = voyage_game(GameStatus::Waiting);
        let mut tracker = weather(1);
        let randomness = [7u8; 32];
        apply_weather_settlement(&mut tracker, &mut game, &randomness);
        // No round is priced yet — the forecast goes live at once.
        assert!((2..=5).contains(&game.weather_duration));
        if let GameMode::Voyage { queued, .. } = &game.mode {
            assert!(queued.is_none());
        }
    }
}
