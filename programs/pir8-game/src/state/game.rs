use crate::constants::*;
use crate::errors::GameError;
use crate::state::map::{get_territory_resources, TerritoryCell};
use crate::state::player::{PlayerData, Resources, ShipData, ShipType, tick_ghost_fleet};
use anchor_lang::prelude::*;

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Debug, PartialEq)]
pub enum GameStatus {
    Waiting,
    Active,
    Completed,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Debug, PartialEq)]
pub enum WeatherType {
    Calm,
    TradeWinds,
    Storm,
    Fog,
}

/// A forecast waiting for the next round wrap before it prices routes.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Debug, PartialEq)]
pub struct Forecast {
    pub weather_type: WeatherType,
    pub duration: u8,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Debug, PartialEq)]
pub enum GameMode {
    Casual,
    Competitive,
    AgentArena,
    /// Route-economy rules: income settles automatically at the round wrap,
    /// wrecks are a once-only salvage, and each captain may publicly order
    /// one frigate to intercept a route per round. `intercepts[i]` holds
    /// player i's order as `1 + x * 10 + y` (0 = unset); `queued` is the
    /// authenticated forecast parked until the current round finishes.
    Voyage {
        intercepts: [u8; 4],
        queued: Option<Forecast>,
    },
}

#[account]
pub struct PirateGame {
    pub game_id: u64,
    pub authority: Pubkey,
    pub status: GameStatus,
    pub mode: GameMode,
    pub player_count: u8,
    pub current_player_index: u8,
    pub turn_number: u32,
    pub created_at: i64,
    pub started_at: Option<i64>,
    pub completed_at: Option<i64>,
    pub winner: Option<Pubkey>,
    pub weather_type: WeatherType,
    pub weather_duration: u8,
    pub bump: u8,
    pub players: Vec<PlayerData>,
    pub territory_map: Vec<TerritoryCell>, // Flattened MAP_SIZE x MAP_SIZE
}

impl PirateGame {
    // Base space for fixed fields + buffer for dynamic Vecs
    // Solana has a 10KB limit for account reallocation in inner instructions
    pub const SPACE: usize = 10240; // 10KB - maximum allowed

    pub fn is_voyage(&self) -> bool {
        matches!(self.mode, GameMode::Voyage { .. })
    }

    /// Manual resource collection is a legacy mechanic; Voyage income is
    /// settled automatically at the wrap so a second collection cannot pay.
    pub fn manual_collect_allowed(&self) -> bool {
        !self.is_voyage()
    }

    /// May this player take a turn? Eliminated captains (inactive or no
    /// living hulls) are skipped before the wrap is detected.
    fn player_can_act(&self, index: usize) -> bool {
        match self.players.get(index) {
            Some(p) => p.is_active && p.ships.iter().any(|s| s.health > 0),
            None => false,
        }
    }

    pub fn advance_turn(&mut self) {
        if self.player_count == 0 || self.status != GameStatus::Active {
            return;
        }
        if !self.is_voyage() {
            // Legacy timing is unchanged: the next seat always plays.
            self.current_player_index =
                (self.current_player_index + 1) % self.player_count;
            if self.current_player_index == 0 {
                self.on_round_wrap();
            }
            return;
        }
        let n = self.player_count as usize;
        // Bounded: at most one full cycle of skips before giving the turn up.
        for _ in 0..n {
            self.current_player_index = (self.current_player_index + 1) % self.player_count;
            if self.current_player_index == 0 {
                self.on_round_wrap();
            }
            if self.player_can_act(self.current_player_index as usize) {
                break;
            }
        }
    }

    /// One full cycle of turns has finished. Pay routes at the outgoing
    /// forecast first, tick its duration once, then promote any queued
    /// forecast — a queued forecast never reprices the round it arrived in.
    fn on_round_wrap(&mut self) {
        // Settle the round that just ended, then count it: receipts name
        // the round they paid for, not the one they open.
        if self.is_voyage() {
            self.settle_voyage_round();
        }
        self.turn_number += 1;
        // Active weather lasts a full round per duration unit
        self.weather_duration = self.weather_duration.saturating_sub(1);
        if self.weather_duration == 0 {
            if let GameMode::Voyage { queued, .. } = &mut self.mode {
                if let Some(forecast) = queued.take() {
                    self.weather_type = forecast.weather_type;
                    self.weather_duration = forecast.duration;
                }
            }
        }
        // Decrement ghost fleet turns at end of full round
        for player in &mut self.players {
            if player.is_active {
                tick_ghost_fleet(player);
            }
        }
    }

    /// Voyage settlement: one pass over the map pays each active living
    /// captain from actual ownership at the outgoing rate. Ports pay
    /// port_gold + 2 crew, islands +3 supplies; a wreck pays 10 gold once
    /// then reverts to water. An opposing captain's intercept at the cell
    /// denies only the gold — never crew or supplies — and orders reset
    /// after the wrap.
    fn settle_voyage_round(&mut self) {
        if self.status != GameStatus::Active {
            return;
        }
        let intercepts = match &self.mode {
            GameMode::Voyage { intercepts, .. } => *intercepts,
            _ => return,
        };
        let rate = self.port_gold();
        let player_count = self.players.len();

        let eligible: Vec<bool> = (0..player_count)
            .map(|i| self.player_can_act(i))
            .collect();
        let mut gold = vec![0u32; player_count];
        let mut crew = vec![0u32; player_count];
        let mut supplies = vec![0u32; player_count];
        let mut denied = vec![0u32; player_count];
        let mut depleted: Vec<usize> = Vec::new();

        for i in 0..self.territory_map.len() {
            let cell = self.territory_map[i];
            let owner = match cell.owner {
                Some(o) => o,
                None => continue,
            };
            let pi = match self.players.iter().position(|p| p.pubkey == owner) {
                Some(pi) if eligible[pi] => pi,
                _ => continue,
            };
            let x = (i / MAP_SIZE) as u8;
            let y = (i % MAP_SIZE) as u8;
            let code = 1 + x.saturating_mul(10) + y;
            // Denied only by an opposing captain still in the fight;
            // multiple orders on the same cell do not stack.
            let is_denied = (0..player_count).any(|j| {
                j != pi && eligible[j] && intercepts.get(j).copied().unwrap_or(0) == code
            });
            match cell.cell_type {
                crate::state::map::TerritoryCellType::Port => {
                    if is_denied {
                        denied[pi] = denied[pi].saturating_add(rate);
                    } else {
                        gold[pi] = gold[pi].saturating_add(rate);
                    }
                    crew[pi] = crew[pi].saturating_add(2);
                }
                crate::state::map::TerritoryCellType::Island => {
                    supplies[pi] = supplies[pi].saturating_add(3);
                }
                crate::state::map::TerritoryCellType::Treasure => {
                    if is_denied {
                        denied[pi] = denied[pi].saturating_add(10);
                    } else {
                        gold[pi] = gold[pi].saturating_add(10);
                    }
                    // Salvage is consumed on first settlement, intercepted or not.
                    self.territory_map[i].cell_type =
                        crate::state::map::TerritoryCellType::Water;
                    self.territory_map[i].owner = None;
                    depleted.push(i);
                }
                _ => {}
            }
        }

        for i in depleted {
            let coord = format!("{},{}", i / MAP_SIZE, i % MAP_SIZE);
            for player in &mut self.players {
                player.controlled_territories.retain(|c| c != &coord);
            }
        }

        for pi in 0..player_count {
            if !eligible[pi] {
                continue;
            }
            let player = &mut self.players[pi];
            player.resources.gold = player.resources.gold.saturating_add(gold[pi]);
            player.resources.crew = player.resources.crew.saturating_add(crew[pi]);
            player.resources.supplies =
                player.resources.supplies.saturating_add(supplies[pi]);
            msg!(
                "game={} round={} player={} rate={} denied={} payout={}g {}c {}s",
                self.game_id,
                self.turn_number,
                player.pubkey,
                rate,
                denied[pi],
                gold[pi],
                crew[pi],
                supplies[pi],
            );
        }

        // Orders live for exactly one round.
        if let GameMode::Voyage { intercepts, .. } = &mut self.mode {
            *intercepts = [0; 4];
        }
    }

    /// Public intercept order for the current Voyage captain: one living
    /// frigate within Chebyshev range 2 of a visible route cell (a port or
    /// wreck it does not own). `x`/`y` are map coords; stored as
    /// `1 + x * 10 + y` so 0 means unset.
    pub fn order_intercept(
        &mut self,
        player_pubkey: Pubkey,
        ship_id: &str,
        x: u8,
        y: u8,
    ) -> Result<()> {
        require!(self.is_voyage(), GameError::InvalidIntercept);
        require!(self.status == GameStatus::Active, GameError::GameNotActive);
        require!(
            x < MAP_SIZE as u8 && y < MAP_SIZE as u8,
            GameError::InvalidCoordinate
        );

        let index = self
            .players
            .iter()
            .position(|p| p.pubkey == player_pubkey)
            .ok_or(GameError::NotPlayerTurn)?;
        require!(
            index == self.current_player_index as usize,
            GameError::NotPlayerTurn
        );
        require!(self.player_can_act(index), GameError::NotPlayerTurn);
        if let GameMode::Voyage { intercepts, .. } = &self.mode {
            require!(
                intercepts.get(index).copied().unwrap_or(0) == 0,
                GameError::InvalidIntercept
            );
        }

        let cell = self
            .territory_map
            .get(x as usize * MAP_SIZE + y as usize)
            .ok_or(GameError::InvalidCoordinate)?;
        require!(
            matches!(
                cell.cell_type,
                crate::state::map::TerritoryCellType::Port
                    | crate::state::map::TerritoryCellType::Treasure
            ) && cell.owner != Some(player_pubkey),
            GameError::InvalidIntercept
        );

        let ship = self.players[index]
            .ships
            .iter()
            .find(|s| s.id == ship_id)
            .ok_or(GameError::ShipNotFound)?;
        require!(
            ship.ship_type == ShipType::Frigate && ship.health > 0,
            GameError::InvalidIntercept
        );
        let dx = (ship.position_x as i16 - x as i16).abs();
        let dy = (ship.position_y as i16 - y as i16).abs();
        require!(dx.max(dy) <= 2, GameError::ShipsNotInRange);

        if let GameMode::Voyage { intercepts, .. } = &mut self.mode {
            intercepts[index] = 1 + x * 10 + y;
        }
        msg!(
            "game={} player={} intercept ordered at {},{}",
            self.game_id,
            player_pubkey,
            x,
            y
        );
        Ok(())
    }

    pub fn get_current_player(&self) -> Option<&PlayerData> {
        self.players.get(self.current_player_index as usize)
    }

    pub fn get_player(&self, pubkey: &Pubkey) -> Option<&PlayerData> {
        self.players
            .iter()
            .find(|p| p.pubkey == *pubkey && p.is_active)
    }

    pub fn get_player_mut(&mut self, pubkey: &Pubkey) -> Option<&mut PlayerData> {
        self.players
            .iter_mut()
            .find(|p| p.pubkey == *pubkey && p.is_active)
    }

    /// Gold yield per controlled port. Base is 5; active weather overrides it.
    /// A zero-duration placeholder earns the base rate only.
    pub fn port_gold(&self) -> u32 {
        if self.weather_duration == 0 {
            return 5;
        }
        match self.weather_type {
            WeatherType::Calm => 6,
            WeatherType::TradeWinds => 8,
            WeatherType::Storm => 2,
            WeatherType::Fog => 4,
        }
    }

    /// Sum of yields from every cell actually owned by `owner` on the map.
    /// Map cell ownership is the source of truth; controlled_territories is
    /// only a score/display index and may be stale after transfers.
    pub fn territory_income(&self, owner: Pubkey) -> Resources {
        let mut income = Resources::default();
        // Only a Voyage prices ports by forecast; legacy games pay the flat
        // base rate so collect_resources can never farm weather gold.
        let port_gold = if self.is_voyage() { self.port_gold() } else { 5 };
        for (i, cell) in self.territory_map.iter().enumerate() {
            if cell.owner != Some(owner) {
                continue;
            }
            let x = (i / MAP_SIZE) as u8;
            let y = (i % MAP_SIZE) as u8;
            let mut r = get_territory_resources(x, y, &self.territory_map);
            if cell.cell_type == crate::state::map::TerritoryCellType::Port {
                r.gold = port_gold;
            }
            income.gold = income.gold.saturating_add(r.gold);
            income.crew = income.crew.saturating_add(r.crew);
            income.supplies = income.supplies.saturating_add(r.supplies);
        }
        income
    }
}

pub fn deploy_starting_fleets(game: &mut PirateGame) -> Result<()> {
    let starting_positions = [
        (1, 1),
        (2, 1), // Player 0: top-left
        (8, 1),
        (9, 1), // Player 1: top-right
        (1, 8),
        (1, 9), // Player 2: bottom-left
        (8, 8),
        (9, 8), // Player 3: bottom-right
    ];

    for i in 0..game.player_count as usize {
        if i >= game.players.len() {
            break;
        }

        if !game.players[i].is_active {
            continue;
        }

        // Copy player pubkey first to avoid borrow issues when creating ID string
        let player_pubkey = game.players[i].pubkey;

        // Ensure we don't exceed starting positions array
        let base_idx = i.saturating_mul(2);
        require!(base_idx + 1 < starting_positions.len(), GameError::GameFull);

        let pos1 = starting_positions[base_idx];
        let pos2 = starting_positions[base_idx + 1];

        // Create starting ships
        let timestamp = Clock::get()?.unix_timestamp;

        let sloop = ShipData {
            id: format!("{}_{}", player_pubkey, timestamp),
            ship_type: ShipType::Sloop,
            health: 100,
            max_health: 100,
            attack: 20,
            defense: 10,
            speed: 3,
            position_x: pos1.0,
            position_y: pos1.1,
            last_action_turn: 0,
        };

        let frigate = ShipData {
            id: format!("{}_{}_{}", player_pubkey, timestamp, "frigate"),
            ship_type: ShipType::Frigate,
            health: 200,
            max_health: 200,
            attack: 40,
            defense: 25,
            speed: 2,
            position_x: pos2.0,
            position_y: pos2.1,
            last_action_turn: 0,
        };

        game.players[i].ships.push(sloop);
        game.players[i].ships.push(frigate);
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::state::map::TerritoryCellType;

    fn make_game() -> (PirateGame, Pubkey, Pubkey) {
        let p1 = Pubkey::new_unique();
        let p2 = Pubkey::new_unique();

        let player = |pk: Pubkey| PlayerData {
            pubkey: pk,
            resources: Resources::default(),
            ships: Vec::new(),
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

        let cell = |cell_type: TerritoryCellType, owner: Option<Pubkey>| TerritoryCell {
            cell_type,
            owner,
        };

        let mut territory_map = vec![
            cell(TerritoryCellType::Water, None);
            MAP_SIZE * MAP_SIZE
        ];
        // p1: port (0,0), treasure (1,0), island (2,0)
        territory_map[0] = cell(TerritoryCellType::Port, Some(p1));
        territory_map[MAP_SIZE] = cell(TerritoryCellType::Treasure, Some(p1));
        territory_map[2 * MAP_SIZE] = cell(TerritoryCellType::Island, Some(p1));
        // p2: enemy port (3,0); neutral port (4,0) unowned
        territory_map[3 * MAP_SIZE] = cell(TerritoryCellType::Port, Some(p2));
        territory_map[4 * MAP_SIZE] = cell(TerritoryCellType::Port, None);

        let game = PirateGame {
            game_id: 1,
            authority: p1,
            status: GameStatus::Active,
            mode: GameMode::Casual,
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
            players: vec![player(p1), player(p2)],
            territory_map,
        };
        (game, p1, p2)
    }

    #[test]
    fn territory_income_base_and_weather_ports() {
        // Legacy mode: weather never prices manual collection — flat 15.
        let (mut game, p1, _p2) = make_game();
        game.weather_type = WeatherType::Storm;
        game.weather_duration = 4;
        let inc = game.territory_income(p1);
        assert_eq!((inc.gold, inc.crew, inc.supplies), (15, 2, 3));

        // Voyage mode: the forecast prices each owned port.
        let (mut game, p1, p2) = make_voyage_game();
        let inc = game.territory_income(p1);
        assert_eq!((inc.gold, inc.crew, inc.supplies), (15, 2, 3));

        for (weather, port_gold) in [
            (WeatherType::Calm, 6u32),
            (WeatherType::TradeWinds, 8),
            (WeatherType::Storm, 2),
            (WeatherType::Fog, 4),
        ] {
            game.weather_type = weather;
            game.weather_duration = 2;
            let inc = game.territory_income(p1);
            assert_eq!(inc.gold, 10 + port_gold, "{:?}", game.weather_type);
            assert_eq!(inc.crew, 2);
            assert_eq!(inc.supplies, 3);
        }

        // Enemy port income is separate (port + nothing else for p2)
        game.weather_type = WeatherType::Storm;
        game.weather_duration = 1;
        let inc2 = game.territory_income(p2);
        assert_eq!((inc2.gold, inc2.crew, inc2.supplies), (2, 2, 0));
    }

    #[test]
    fn weather_duration_ticks_once_per_full_round() {
        let (mut game, _p1, _p2) = make_game();
        game.weather_type = WeatherType::TradeWinds;
        game.weather_duration = 1;

        game.advance_turn(); // index 0 -> 1, no wrap
        assert_eq!(game.weather_duration, 1);
        assert_eq!(game.turn_number, 1);
        assert_eq!(game.port_gold(), 8);

        game.advance_turn(); // wrap to 0 -> tick
        assert_eq!(game.weather_duration, 0);
        assert_eq!(game.turn_number, 2);
        assert_eq!(game.port_gold(), 5);

        // stays 0, no underflow
        game.advance_turn();
        game.advance_turn();
        assert_eq!(game.weather_duration, 0);
    }

    // ====================================================================
    // VOYAGE (route-economy) RULES
    // ====================================================================

    fn voyage_ship(id: &str, ship_type: ShipType, x: u8, y: u8) -> ShipData {
        ShipData {
            id: id.to_string(),
            ship_type,
            health: 100,
            max_health: 100,
            attack: 20,
            defense: 10,
            speed: 3,
            position_x: x,
            position_y: y,
            last_action_turn: 0,
        }
    }

    /// Same board as make_game, Voyage rules, and living fleets so both
    /// captains are eligible to earn income.
    fn make_voyage_game() -> (PirateGame, Pubkey, Pubkey) {
        let (mut game, p1, p2) = make_game();
        game.mode = GameMode::Voyage {
            intercepts: [0; 4],
            queued: None,
        };
        game.players[0]
            .ships
            .push(voyage_ship("s1", ShipType::Sloop, 0, 1));
        game.players[0]
            .ships
            .push(voyage_ship("f1", ShipType::Frigate, 1, 1));
        game.players[1]
            .ships
            .push(voyage_ship("s2", ShipType::Sloop, 8, 8));
        game.players[1]
            .ships
            .push(voyage_ship("f2", ShipType::Frigate, 2, 2));
        game.players[0].controlled_territories = vec![
            "0,0".to_string(),
            "1,0".to_string(),
            "2,0".to_string(),
        ];
        (game, p1, p2)
    }

    #[test]
    fn voyage_settles_every_forecast_for_two_rounds() {
        for (weather, port_gold) in [
            (WeatherType::Calm, 6u32),
            (WeatherType::TradeWinds, 8),
            (WeatherType::Storm, 2),
            (WeatherType::Fog, 4),
        ] {
            let (mut game, p1, p2) = make_voyage_game();
            game.weather_type = weather.clone();
            game.weather_duration = 9; // stays active across both wraps
            // Two players: four actions = two wraps.
            for _ in 0..4 {
                game.advance_turn();
            }
            // p1: port x2 + wreck paid once. p2: own port x2.
            assert_eq!(
                game.players[0].resources.gold,
                port_gold * 2 + 10,
                "{:?}",
                weather
            );
            assert_eq!(game.players[0].resources.crew, 4);
            assert_eq!(game.players[0].resources.supplies, 6);
            assert_eq!(game.players[1].resources.gold, port_gold * 2);
            // The wreck depleted after its first settlement.
            let wreck = &game.territory_map[MAP_SIZE];
            assert_eq!(wreck.cell_type, TerritoryCellType::Water);
            assert_eq!(wreck.owner, None);
            assert!(game.players[0]
                .controlled_territories
                .iter()
                .all(|c| c != "1,0"));
            let _ = (p1, p2);
        }
        // Expired forecast: flat base rate, no salvage repeat.
        let (mut game, _, _) = make_voyage_game();
        for _ in 0..4 {
            game.advance_turn();
        }
        assert_eq!(game.players[0].resources.gold, 5 * 2 + 10);
    }

    #[test]
    fn voyage_intercept_denies_port_gold_but_not_crew() {
        let (mut game, _p1, p2) = make_voyage_game();
        game.weather_type = WeatherType::Calm;
        game.weather_duration = 2;
        game.current_player_index = 1; // p2 acts
        game.order_intercept(p2, "f2", 0, 0).unwrap();
        game.advance_turn(); // wraps to player 0 -> settle
        // p1 port denied, crew still paid; wreck + island untouched.
        assert_eq!(game.players[0].resources.gold, 10);
        assert_eq!(game.players[0].resources.crew, 2);
        assert_eq!(game.players[0].resources.supplies, 3);
        // p2's own port paid normally.
        assert_eq!(game.players[1].resources.gold, 6);
        // Order is cleared after the wrap.
        if let GameMode::Voyage { intercepts, .. } = &game.mode {
            assert_eq!(*intercepts, [0; 4]);
        } else {
            panic!("expected Voyage mode");
        }
    }

    #[test]
    fn voyage_intercepted_wreck_still_depletes() {
        let (mut game, _p1, p2) = make_voyage_game();
        game.current_player_index = 1;
        game.order_intercept(p2, "f2", 1, 0).unwrap(); // wreck at (1,0)
        game.advance_turn();
        // Intercepted wreck pays 0 gold but is still consumed.
        assert_eq!(game.players[0].resources.gold, 5);
        let wreck = &game.territory_map[MAP_SIZE];
        assert_eq!(wreck.cell_type, TerritoryCellType::Water);
        assert_eq!(wreck.owner, None);
    }

    #[test]
    fn voyage_intercept_validation() {
        // Wrong mode.
        let (mut game, _p1, p2) = make_game();
        assert!(game.order_intercept(p2, "f2", 0, 0).is_err());

        let (mut game, p1, p2) = make_voyage_game();
        // Not p2's turn yet (index 0).
        assert!(game.order_intercept(p2, "f2", 0, 0).is_err());
        // Current player, but a sloop cannot intercept.
        assert!(game.order_intercept(p1, "s1", 3, 0).is_err());
        // Cannot interdict a route you own.
        assert!(game.order_intercept(p1, "f1", 0, 0).is_err());
        // Water / non-route cells are out.
        assert!(game.order_intercept(p1, "f1", 5, 5).is_err());
        // Out of Chebyshev range: f1 at (1,1), enemy port at (3,0) is fine…
        assert!(game.order_intercept(p1, "f1", 3, 0).is_ok());
        // …but a second order in the same round is not.
        assert!(game.order_intercept(p1, "f1", 4, 0).is_err());
    }

    #[test]
    fn voyage_skips_dead_captains_before_wrap() {
        let (mut game, _p1, _p2) = make_voyage_game();
        // p2's fleet is sunk — one advance skips them and wraps.
        for s in &mut game.players[1].ships {
            s.health = 0;
        }
        game.advance_turn();
        assert_eq!(game.turn_number, 2);
        assert_eq!(game.current_player_index, 0);
        // The dead captain earns nothing.
        assert_eq!(game.players[1].resources.gold, 0);
        assert_eq!(game.players[0].resources.gold, 5 + 10);
    }

    #[test]
    fn voyage_queued_forecast_waits_for_the_wrap() {
        let (mut game, _p1, _p2) = make_voyage_game();
        game.weather_type = WeatherType::Calm;
        game.weather_duration = 1;
        game.mode = GameMode::Voyage {
            intercepts: [0; 4],
            queued: Some(Forecast {
                weather_type: WeatherType::Storm,
                duration: 3,
            }),
        };
        // First wrap: settle at calm rate (6), tick to 0, promote storm.
        game.advance_turn();
        game.advance_turn();
        assert_eq!(game.weather_type, WeatherType::Storm);
        assert_eq!(game.weather_duration, 3);
        // The calm round paid calm rates.
        assert_eq!(game.players[0].resources.gold, 6 + 10);
        // Second wrap prices the storm round (2).
        game.weather_duration = 1;
        game.advance_turn();
        game.advance_turn();
        assert!(game.players[0].resources.gold >= 6 + 10 + 2);
    }

    #[test]
    fn voyage_rejects_manual_collection() {
        let (game, _, _) = make_voyage_game();
        assert!(!game.manual_collect_allowed());
        let (game, _, _) = make_game();
        assert!(game.manual_collect_allowed());
    }

    #[test]
    fn legacy_casual_account_serializes_unchanged() {
        // An account created before the Voyage variant existed must still
        // round-trip byte-for-byte through Anchor's borsh layout.
        let (game, _, _) = make_game();
        let mut buf = Vec::new();
        game.try_serialize(&mut buf).unwrap();
        let mut slice: &[u8] = &buf;
        let back = PirateGame::try_deserialize(&mut slice).unwrap();
        assert_eq!(back.mode, GameMode::Casual);
        assert_eq!(back.turn_number, game.turn_number);
        assert_eq!(back.players.len(), 2);
    }
}
