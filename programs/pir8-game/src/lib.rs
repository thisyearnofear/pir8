use anchor_lang::prelude::*;

pub mod constants;
pub mod errors;
pub mod events;
pub mod instructions;
pub mod state;

use instructions::*;
use state::game::GameMode;
use state::player::ShipType;

declare_id!("2TZwkCc8ffz7NGWYF3koXyRm75DHq9VL9kvHxXZu8kLy");

#[program]
pub mod pir8_game {
    use super::*;

    // ============================================================================
    // AGENT MANAGEMENT
    // ============================================================================

    pub fn register_agent(
        ctx: Context<RegisterAgent>,
        name: String,
        version: String,
        twitter: Option<String>,
        website: Option<String>,
    ) -> Result<()> {
        instructions::register_agent(ctx, name, version, twitter, website)
    }

    pub fn delegate_agent_control(
        ctx: Context<DelegateAgentControl>,
        delegate: Option<Pubkey>,
    ) -> Result<()> {
        instructions::delegate_agent_control(ctx, delegate)
    }

    // ============================================================================
    // GAME LIFECYCLE (MATCHMAKING)
    // ============================================================================

    pub fn create_game(ctx: Context<CreateGame>, game_id: u64, mode: GameMode) -> Result<()> {
        instructions::create_game(ctx, game_id, mode)
    }

    pub fn join_game(ctx: Context<JoinGame>) -> Result<()> {
        instructions::join_game(ctx)
    }

    pub fn start_game(ctx: Context<StartGame>) -> Result<()> {
        instructions::start_game(ctx)
    }

    // ============================================================================
    // SESSION KEY / DELEGATE SUPPORT
    // ============================================================================

    pub fn join_game_via_delegate(ctx: Context<JoinGameViaDelegate>) -> Result<()> {
        instructions::join_game_via_delegate(ctx)
    }

    pub fn move_ship_via_delegate(
        ctx: Context<MakeMoveViaDelegate>,
        ship_id: String,
        to_x: u8,
        to_y: u8,
        decision_time_ms: Option<u64>,
    ) -> Result<()> {
        instructions::move_ship_via_delegate(ctx, ship_id, to_x, to_y, decision_time_ms)
    }

    // ============================================================================
    // GAMEPLAY (MOVES)
    // ============================================================================

    pub fn move_ship(
        ctx: Context<MakeMove>,
        ship_id: String,
        to_x: u8,
        to_y: u8,
        decision_time_ms: Option<u64>,
    ) -> Result<()> {
        instructions::move_ship(ctx, ship_id, to_x, to_y, decision_time_ms)
    }

    pub fn attack_ship(
        ctx: Context<MakeMove>,
        attacker_ship_id: String,
        target_ship_id: String,
    ) -> Result<()> {
        instructions::attack_ship(ctx, attacker_ship_id, target_ship_id)
    }

    pub fn claim_territory(ctx: Context<MakeMove>, ship_id: String) -> Result<()> {
        instructions::claim_territory(ctx, ship_id)
    }

    pub fn collect_resources(ctx: Context<MakeMove>) -> Result<()> {
        instructions::collect_resources(ctx)
    }

    /// Voyage mode: publicly order a frigate to intercept a route cell.
    pub fn intercept_route(
        ctx: Context<MakeMove>,
        ship_id: String,
        x: u8,
        y: u8,
    ) -> Result<()> {
        instructions::intercept_route(ctx, ship_id, x, y)
    }

    pub fn build_ship(
        ctx: Context<MakeMove>,
        ship_type: ShipType,
        port_x: u8,
        port_y: u8,
    ) -> Result<()> {
        instructions::build_ship(ctx, ship_type, port_x, port_y)
    }

    pub fn scan_coordinate(
        ctx: Context<MakeMove>,
        coordinate_x: u8,
        coordinate_y: u8,
    ) -> Result<()> {
        instructions::scan_coordinate(ctx, coordinate_x, coordinate_y)
    }

    pub fn activate_ghost_fleet(ctx: Context<ActivateGhostFleet>) -> Result<()> {
        instructions::activate_ghost_fleet_instruction(ctx)
    }

    pub fn end_turn(ctx: Context<MakeMove>) -> Result<()> {
        instructions::end_turn(ctx)
    }

    pub fn check_and_complete_game(ctx: Context<MakeMove>) -> Result<()> {
        instructions::check_and_complete_game(ctx)
    }

    pub fn claim_winnings(ctx: Context<ClaimWinnings>) -> Result<()> {
        instructions::claim_winnings(ctx)
    }

    // ============================================================================
    // VRF WEATHER
    // ============================================================================

    pub fn request_weather_randomness(
        ctx: Context<RequestWeatherRandomness>,
        client_seed: u8,
        high_priority: bool,
    ) -> Result<()> {
        instructions::request_weather_randomness(ctx, client_seed, high_priority)
    }

    pub fn callback_weather_randomness(
        ctx: Context<CallbackWeatherRandomness>,
        randomness: [u8; 32],
        client_seed: u8,
    ) -> Result<()> {
        instructions::callback_weather_randomness(ctx, randomness, client_seed)
    }

    /// DEV-ONLY: authority settles pending weather without the VRF oracle.
    /// Remove before any competitive use.
    pub fn debug_settle_weather(
        ctx: Context<DebugSettleWeather>,
        randomness: [u8; 32],
    ) -> Result<()> {
        instructions::debug_settle_weather(ctx, randomness)
    }

    // ============================================================================
    // ADMIN
    // ============================================================================

    pub fn reset_game(ctx: Context<ResetGame>) -> Result<()> {
        instructions::reset_game(ctx)
    }
}
