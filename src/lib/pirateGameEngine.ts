import {
  Player,
  GameState,
  GameMap,
  Ship,
  ShipType,
  Coordinate,
  GameAction,
  Resources,
  GameEvent,
  WeatherEffect,
  TerritoryCellType,
} from "../types/game";
import { GAME_CONFIG } from "../utils/constants";
import {
  initializeShipAbility,
  tickAbilityCooldown,
  tickShipEffects,
} from "./shipAbilities";
import { coordinateToString, stringToCoordinate, calculateDistance } from "./engine/utils";
import { MapEngine } from "./engine/map";
import { territoryIncome, settleRoutes, canIntercept } from "./engine/weather";
import { CombatEngine } from "./engine/combat";
import { ResourceEngine } from "./engine/resources";
import { VictoryEngine } from "./engine/victory";
import { AIEngine, type AIOption, type AIReasoning, type AIDecision } from "./engine/ai";

export type { AIOption, AIReasoning, AIDecision };

/**
 * High-level game engine that manages game flow and player actions
 */
export class PirateGameManager {
  // ===== UTILITY FUNCTIONS =====

  static coordinateToString(coordinate: Coordinate): string {
    return coordinateToString(coordinate);
  }

  static stringToCoordinate(coordinateStr: string): Coordinate {
    return stringToCoordinate(coordinateStr);
  }

  static calculateDistance(coord1: Coordinate, coord2: Coordinate): number {
    return calculateDistance(coord1, coord2);
  }

  static generateStartingResources(): Resources {
    return {
      gold: 1000,
      crew: 50,
      cannons: 10,
      supplies: 100,
      wood: 0,
      rum: 0,
    };
  }

  static createGameMap(size: number = 10): GameMap {
    return MapEngine.createGameMap(size);
  }

  static checkLocationEvent(_territoryType: TerritoryCellType): {
    message: string;
    resourceChange?: Partial<Resources>;
    healthChange?: number;
  } | null {
    // Logic currently in PirateGameEngine
    return null; 
  }

  static createStartingFleet(
    playerId: string,
    startingPosition: Coordinate,
  ): Ship[] {
    return [
      {
        id: `${playerId}_sloop_1`,
        type: "sloop",
        health: 100,
        maxHealth: 100,
        attack: 25,
        defense: 10,
        speed: 3,
        position: startingPosition,
        resources: {
          gold: 0,
          crew: 0,
          cannons: 0,
          supplies: 0,
          wood: 0,
          rum: 0,
        },
        ability: initializeShipAbility("sloop"),
        activeEffects: [],
      },
      {
        id: `${playerId}_frigate_1`,
        type: "frigate",
        health: 200,
        maxHealth: 200,
        attack: 40,
        defense: 25,
        speed: 2,
        position: { x: startingPosition.x + 1, y: startingPosition.y },
        resources: {
          gold: 0,
          crew: 0,
          cannons: 0,
          supplies: 0,
          wood: 0,
          rum: 0,
        },
        ability: initializeShipAbility("frigate"),
        activeEffects: [],
      },
    ];
  }

  static createNewGame(players: Player[], gameId: string): GameState {
    const gameMap = MapEngine.createGameMap(GAME_CONFIG.MAP_SIZE);

    const startingPositions = this.generateStartingPositions(
      players.length,
      gameMap.size,
    );

    const initializedPlayers = players.map((player, index) => ({
      ...player,
      resources: this.generateStartingResources(),
      ships: this.createStartingFleet(
        player.publicKey,
        startingPositions[index]?.[0] || { x: 0, y: 0 },
      ),
      controlledTerritories: player.controlledTerritories || [],
      totalScore: player.totalScore || 0,
      isActive: true,
      consecutiveAttacks: player.consecutiveAttacks || 0,
      lastActionWasAttack: player.lastActionWasAttack || false,
      scannedCoordinates: player.scannedCoordinates || [],
      scanCharges: player.scanCharges || 3,
      speedBonusAccumulated: player.speedBonusAccumulated || 0,
      averageDecisionTimeMs: player.averageDecisionTimeMs || 0,
      totalMoves: player.totalMoves || 0,
    }));

    return {
      gameId,
      gameMode: "Casual",
      players: initializedPlayers,
      currentPlayerIndex: 0,
      gameMap,
      gameStatus: "waiting",
      currentPhase: "deployment",
      turnNumber: 1,
      turnTimeRemaining: GAME_CONFIG.TURN_TIMEOUT,
      pendingActions: [],
      eventLog: [],
      globalWeather: this.generateRandomWeather(),
    };
  }

  static generateStartingPositions(
    playerCount: number,
    mapSize: number,
  ): Coordinate[][] {
    const positions: Coordinate[][] = [];
    const corners = [
      [
        { x: 1, y: 1 },
        { x: 2, y: 1 },
      ],
      [
        { x: mapSize - 2, y: 1 },
        { x: mapSize - 1, y: 1 },
      ],
      [
        { x: 1, y: mapSize - 2 },
        { x: 1, y: mapSize - 1 },
      ],
      [
        { x: mapSize - 2, y: mapSize - 1 },
        { x: mapSize - 1, y: mapSize - 2 },
      ],
    ];

    for (let i = 0; i < playerCount && i < corners.length; i++) {
      if (corners[i]) {
        positions.push(corners[i]!);
      }
    }

    return positions;
  }

  static processTurnAction(
    gameState: GameState,
    action: GameAction,
    randomFn: () => number = Math.random,
  ): {
    updatedGameState: GameState;
    success: boolean;
    message: string;
  } {
    const { type, player } = action;
    const currentPlayer = gameState.players.find((p) => p.publicKey === player);

    if (!currentPlayer) {
      return {
        updatedGameState: gameState,
        success: false,
        message: "Player not found",
      };
    }

    if (gameState.gameStatus === "completed") {
      return {
        updatedGameState: gameState,
        success: false,
        message: "Battle is already complete",
      };
    }

    // Rules v2 acts only through the captain holding the helm, and only
    // while the match is actually live.
    if (gameState.rulesVersion === 2) {
      const helm = gameState.players[gameState.currentPlayerIndex];
      if (
        gameState.gameStatus !== "active" ||
        helm?.publicKey !== player ||
        !helm.isActive ||
        !helm.ships.some((s) => s.health > 0)
      ) {
        return {
          updatedGameState: gameState,
          success: false,
          message: "Not your turn",
        };
      }
    }

    let result: { updatedGameState: GameState; success: boolean; message: string };
    switch (type) {
      case "intercept_route":
        result = this.processInterceptRouteAction(gameState, action);
        break;
      case "move_ship":
        result = this.processShipMovementAction(gameState, action);
        break;
      case "attack":
        result = CombatEngine.processAttackAction(gameState, action, randomFn);
        break;
      case "claim_territory":
        result = this.processTerritoryClaimAction(gameState, action);
        break;
      case "collect_resources":
        result = ResourceEngine.processResourceCollectionAction(gameState, action);
        break;
      case "build_ship":
        result = ResourceEngine.processShipBuildAction(gameState, action);
        break;
      default:
        return {
          updatedGameState: gameState,
          success: false,
          message: "Unknown action type",
        };
    }

    if (!result.success) return result;
    const endCheck = VictoryEngine.checkGameEnd(result.updatedGameState);
    if (!endCheck.isGameOver) return result;

    const winnerName = endCheck.winner?.username || endCheck.winner?.publicKey;
    return {
      ...result,
      updatedGameState: endCheck.updatedGameState,
      message: winnerName ? `${result.message} ${winnerName} wins the battle!` : `${result.message} Battle complete!`,
    };
  }

  static processShipMovementAction(
    gameState: GameState,
    action: GameAction,
  ): { updatedGameState: GameState; success: boolean; message: string } {
    const { data, player } = action;
    const { shipId, toCoordinate } = data;

    if (!shipId || !toCoordinate) {
      return {
        updatedGameState: gameState,
        success: false,
        message: "Missing ship ID or destination",
      };
    }

    const playerIndex = gameState.players.findIndex(
      (p) => p.publicKey === player,
    );
    if (playerIndex === -1) {
      return {
        updatedGameState: gameState,
        success: false,
        message: "Player not found",
      };
    }
    const currentPlayer = gameState.players[playerIndex];
    if (!currentPlayer) {
      return {
        updatedGameState: gameState,
        success: false,
        message: "Current player not found",
      };
    }
    const ship = currentPlayer.ships.find((s) => s.id === shipId);

    if (!ship) {
      return {
        updatedGameState: gameState,
        success: false,
        message: "Ship not found",
      };
    }

    const toPosition = stringToCoordinate(toCoordinate);

    // Validate path
    if (!MapEngine.isPathClear(gameState.gameMap, ship.position, toPosition)) {
      return {
        updatedGameState: gameState,
        success: false,
        message: "Path is blocked",
      };
    }

    // Berths are single-occupancy: sailing onto an occupied cell used to
    // stack ships silently (enemy taps routed to move). Tap the occupant to
    // fight it instead.
    const occupant = gameState.players.flatMap((p) => p.ships).find(
      (s) => s.health > 0 && s.position.x === toPosition.x && s.position.y === toPosition.y,
    );
    if (occupant) {
      return {
        updatedGameState: gameState,
        success: false,
        message: "That berth is occupied — tap the ship there to fight it.",
      };
    }

    const moveResult = {
      success: true,
      updatedShip: { ...ship, position: { x: toPosition.x, y: toPosition.y } },
      message: "Movement processed",
    };

    if (!moveResult.success) {
      return {
        updatedGameState: gameState,
        success: false,
        message: "Movement failed",
      };
    }

    const updatedPlayers = [...gameState.players];
    if (!currentPlayer) {
      return {
        updatedGameState: gameState,
        success: false,
        message: "Current player not found",
      };
    }

    let eventMessage = "";
    let healthChange = 0;
    let resourceChange: Partial<Resources> = {};

    const territory = gameState.gameMap.cells[toPosition.x]?.[toPosition.y];
    if (territory) {
      const event = this.checkLocationEvent(territory.type);
      if (event) {
        eventMessage = ` ${event.message}`;
        healthChange = event.healthChange || 0;
        resourceChange = event.resourceChange || {};
      }
    }

    const updatedShips = currentPlayer.ships.map((s) => {
      if (s.id === shipId) {
        const newHealth = Math.max(0, s.health + healthChange);
        return {
          ...moveResult.updatedShip!,
          previousPosition: { ...s.position },
          position: { ...moveResult.updatedShip!.position },
          health: newHealth,
        };
      }
      return {
        ...s,
        previousPosition: s.previousPosition
          ? { ...s.previousPosition }
          : undefined,
        position: { ...s.position },
      };
    });

    const updatedResources = { ...currentPlayer.resources };
    if (resourceChange) {
      for (const [key, val] of Object.entries(resourceChange)) {
        // @ts-ignore
        updatedResources[key] = (updatedResources[key] || 0) + val;
      }
    }

    updatedPlayers[playerIndex] = {
      ...currentPlayer,
      ships: updatedShips,
      resources: updatedResources,
      publicKey: currentPlayer.publicKey,
      consecutiveAttacks: 0,
      lastActionWasAttack: false,
    };

    const moveEvent: GameEvent = {
      id: `event_${Date.now()}`,
      type: "ship_moved",
      playerId: player,
      turnNumber: gameState.turnNumber,
      timestamp: Date.now(),
      description: `${moveResult.updatedShip!.type} moved to ${toCoordinate}.${eventMessage}`,
      data: {
        shipId,
        from: coordinateToString(ship.position),
        to: toCoordinate,
      },
    };

    const updatedGameState = {
      ...gameState,
      players: updatedPlayers,
      eventLog: [...gameState.eventLog, moveEvent].slice(-10),
    };

    return {
      updatedGameState,
      success: true,
      message: moveResult.message + eventMessage,
    };
  }

  /**
   * Public intercept order: a frigate within two squares of a port or wreck
   * it does not own denies that route's gold at the next settlement.
   * Consumes the captain's normal action for the round.
   */
  static processInterceptRouteAction(
    gameState: GameState,
    action: GameAction,
  ): { updatedGameState: GameState; success: boolean; message: string } {
    const { data, player } = action;
    const { shipId, toCoordinate } = data;
    const captain = gameState.players.find((p) => p.publicKey === player);
    if (!captain || !shipId || !toCoordinate) {
      return {
        updatedGameState: gameState,
        success: false,
        message: "Missing intercept order",
      };
    }
    if (!canIntercept(gameState, captain, shipId, toCoordinate)) {
      return {
        updatedGameState: gameState,
        success: false,
        message: "Cannot intercept that route",
      };
    }
    return {
      updatedGameState: {
        ...gameState,
        intercepts: {
          ...(gameState.intercepts ?? {}),
          [player]: toCoordinate,
        },
      },
      success: true,
      message: `Intercept ordered on ${toCoordinate}`,
    };
  }

  static canIntercept(
    gameState: GameState,
    captain: Player,
    shipId: string,
    coordinate: string,
  ): boolean {
    return canIntercept(gameState, captain, shipId, coordinate);
  }

  static advanceTurn(
    gameState: GameState,
    nextWeather: () => WeatherEffect = () => PirateGameManager.generateRandomWeather(),
  ): GameState {
    if (gameState.gameStatus === "completed") return gameState;
    const MAX_SCAN_CHARGES = 5;

    const updatedPlayers = gameState.players.map((player) => ({
      ...player,
      scanCharges: Math.min((player.scanCharges || 0) + 1, MAX_SCAN_CHARGES),
      consecutiveAttacks: 0,
      lastActionWasAttack: false,
      ships: player.ships.map((ship) => {
        let updated = tickAbilityCooldown(ship);
        updated = tickShipEffects(updated);
        return updated;
      }),
    }));

    let nextPlayerIndex =
      (gameState.currentPlayerIndex + 1) % updatedPlayers.length;
    let turnNumber = gameState.turnNumber;
    let updatedWeather = gameState.globalWeather;
    let playersWithIncome = updatedPlayers;

    // Skip eliminated players first (bounded), so a dead tail player can't
    // hide the fact that the index actually wrapped.
    for (let i = 0; i < updatedPlayers.length; i++) {
      const candidate = updatedPlayers[nextPlayerIndex];
      if (
        candidate?.isActive &&
        candidate.ships.some((ship) => ship.health > 0)
      ) {
        break;
      }
      nextPlayerIndex = (nextPlayerIndex + 1) % updatedPlayers.length;
    }

    // Landing at or behind the current index — including after skipping a
    // dead final player — means a full round completed.
    let settled: Pick<
      GameState,
      "players" | "gameMap" | "lastIncome" | "intercepts"
    > | null = null;
    if (nextPlayerIndex <= gameState.currentPlayerIndex) {
      turnNumber++;

      if (gameState.rulesVersion === 2) {
        // Route settlement: one automatic payout per round from actual map
        // ownership, priced at the outgoing forecast, with interception.
        settled = settleRoutes({
          ...gameState,
          players: updatedPlayers,
        });
        playersWithIncome = settled.players;
      } else {
        // Passive territory income, paid once per completed round to every
        // player still in the game, priced at the weather that was active
        // during it.
        playersWithIncome = updatedPlayers.map((player) => {
          if (!player.isActive || !player.ships.some((ship) => ship.health > 0)) {
            return player;
          }
          const income = territoryIncome(
            gameState.gameMap,
            player.publicKey,
            gameState.globalWeather,
          );
          return {
            ...player,
            resources: {
              ...player.resources,
              gold: player.resources.gold + income.gold,
              crew: player.resources.crew + income.crew,
              supplies: player.resources.supplies + income.supplies,
            },
          };
        });
      }

      if (gameState.scenario && turnNumber > gameState.scenario.rounds) {
        // Scripted charts end on the last settlement — no random sequel
        // forecast is drawn for a match that is already scored.
        updatedWeather = undefined;
      } else if (updatedWeather && updatedWeather.duration > 0) {
        updatedWeather = {
          ...updatedWeather,
          duration: updatedWeather.duration - 1,
        };

        if (updatedWeather.duration === 0) {
          updatedWeather = this.rollNextWeather(gameState, nextWeather);
        }
      } else {
        updatedWeather = this.rollNextWeather(gameState, nextWeather);
      }
    }

    const advancedState: GameState = {
      ...gameState,
      players: playersWithIncome,
      gameMap: settled?.gameMap ?? gameState.gameMap,
      lastIncome: settled?.lastIncome ?? gameState.lastIncome,
      // Scenario matches keep every round's receipts for the closing log.
      incomeHistory:
        gameState.scenario && settled?.lastIncome
          ? [...(gameState.incomeHistory ?? []), settled.lastIncome]
          : gameState.incomeHistory,
      intercepts: settled?.intercepts ?? gameState.intercepts,
      currentPlayerIndex: nextPlayerIndex,
      turnNumber,
      turnTimeRemaining: GAME_CONFIG.TURN_TIMEOUT,
      globalWeather: updatedWeather,
    };

    return VictoryEngine.checkGameEnd(advancedState).updatedGameState;
  }

  /**
   * What blows in after the outgoing forecast expires. Scripted scenarios
   * fix the sequel; everything else defers to the injected generator.
   */
  private static rollNextWeather(
    gameState: GameState,
    nextWeather: () => WeatherEffect,
  ): WeatherEffect {
    if (
      gameState.scenario?.id === "blackwater" &&
      gameState.globalWeather?.type === "trade_winds"
    ) {
      return { type: "storm", duration: 3, effect: {} };
    }
    return nextWeather();
  }

  static generateRandomWeather(): WeatherEffect {
    const weatherTypes = [
      {
        type: "calm" as const,
        duration: 2,
        effect: { resourceModifier: 1.2, movementModifier: 1.0 },
      },
      {
        type: "trade_winds" as const,
        duration: 3,
        effect: { movementModifier: 1.5, resourceModifier: 1.1 },
      },
      {
        type: "storm" as const,
        duration: 2,
        effect: {
          movementModifier: 0.5,
          damageModifier: 1.3,
          resourceModifier: 0.8,
        },
      },
      {
        type: "fog" as const,
        duration: 3,
        effect: {
          visibilityReduced: true,
          movementModifier: 0.7,
          damageModifier: 0.8,
        },
      },
    ];

    const randomIndex = Math.floor(Math.random() * weatherTypes.length);
    return (
      weatherTypes[randomIndex] || {
        type: "calm",
        duration: 2,
        effect: { resourceModifier: 1.2, movementModifier: 1.0 },
      }
    );
  }

  static processTerritoryClaimAction(gameState: GameState, action: GameAction) {
    const { data, player } = action;
    const { shipId, toCoordinate } = data;

    if (!shipId || !toCoordinate) {
      return {
        updatedGameState: gameState,
        success: false,
        message: "Missing ship ID or coordinate for claiming",
      };
    }

    const playerIndex = gameState.players.findIndex(
      (p) => p.publicKey === player,
    );
    if (playerIndex === -1) {
      return {
        updatedGameState: gameState,
        success: false,
        message: "Player not found",
      };
    }
    const currentPlayer = gameState.players[playerIndex];
    if (!currentPlayer) {
      return {
        updatedGameState: gameState,
        success: false,
        message: "Current player not found",
      };
    }
    const ship = currentPlayer.ships.find((s) => s.id === shipId);

    if (!ship) {
      return {
        updatedGameState: gameState,
        success: false,
        message: "Ship not found",
      };
    }

    const shipCoordinate = coordinateToString(ship.position);
    if (shipCoordinate !== toCoordinate) {
      return {
        updatedGameState: gameState,
        success: false,
        message: "Ship must be at territory to claim it",
      };
    }

    const coord = stringToCoordinate(toCoordinate);
    const territory = gameState.gameMap.cells[coord.x]?.[coord.y];

    if (!territory) {
      return {
        updatedGameState: gameState,
        success: false,
        message: "Territory not found",
      };
    }

    if (gameState.rulesVersion === 2) {
      if (
        territory.type !== "port" &&
        territory.type !== "island" &&
        territory.type !== "treasure"
      ) {
        return {
          updatedGameState: gameState,
          success: false,
          message: "Nothing to claim here",
        };
      }
      if (ship.health <= 0) {
        return {
          updatedGameState: gameState,
          success: false,
          message: "That ship is sunk",
        };
      }
    }

    if (territory.owner === player) {
      return {
        updatedGameState: gameState,
        success: false,
        message: "Territory already owned by you",
      };
    }

    const updatedCells = gameState.gameMap.cells.map((row, x) =>
      row.map((cell, y) => {
        if (x === coord.x && y === coord.y) {
          return { ...cell, owner: player };
        }
        return cell;
      }),
    );

    const claimResult = {
      success: true,
      message: `Territory ${toCoordinate} claimed!`,
      updatedMap: { ...gameState.gameMap, cells: updatedCells },
    };

    if (!claimResult.success) {
      return {
        updatedGameState: gameState,
        success: false,
        message: (claimResult as any).message || "Claim failed",
      };
    }

    const updatedPlayers = gameState.players.map((p) => {
      // A claim transfers ownership: drop the coordinate from the former
      // owner's index so their territory count can't go stale.
      if (
        gameState.rulesVersion === 2 &&
        territory.owner &&
        p.publicKey === territory.owner &&
        p.publicKey !== player
      ) {
        return {
          ...p,
          controlledTerritories: p.controlledTerritories.filter(
            (c) => c !== toCoordinate,
          ),
        };
      }
      return p;
    });
    const targetPlayer = updatedPlayers[playerIndex];
    if (!targetPlayer) {
      return {
        updatedGameState: gameState,
        success: false,
        message: "Player not found",
      };
    }

    updatedPlayers[playerIndex] = {
      ...targetPlayer,
      publicKey: targetPlayer.publicKey,
      controlledTerritories: [
        ...targetPlayer.controlledTerritories,
        toCoordinate,
      ],
      consecutiveAttacks: 0,
      lastActionWasAttack: false,
    };

    const updatedGameState = {
      ...gameState,
      gameMap: claimResult.updatedMap,
      players: updatedPlayers,
    };

    return {
      updatedGameState,
      success: true,
      message: claimResult.message,
    };
  }

  // ===== DELEGATED METHODS =====

  static checkGameEnd(gameState: GameState): {
    isGameOver: boolean;
    winner: Player | null;
    updatedGameState: GameState;
  } {
    return VictoryEngine.checkGameEnd(gameState);
  }

  static resign(gameState: GameState, player: string): GameState {
    return VictoryEngine.resign(gameState, player);
  }

  static shouldResign(player: Player, gameState: GameState): boolean {
    return VictoryEngine.shouldResign(player, gameState);
  }

  static processResourceCollectionAction(
    gameState: GameState,
    action: GameAction,
  ) {
    return ResourceEngine.processResourceCollectionAction(gameState, action);
  }

  static processShipBuildAction(gameState: GameState, action: GameAction) {
    return ResourceEngine.processShipBuildAction(gameState, action);
  }

  static getShipBuildingCosts(shipType: ShipType): Resources {
    return ResourceEngine.getShipBuildingCosts(shipType);
  }

  static getResourceCollectionMultiplier(shipType: ShipType): number {
    return ResourceEngine.getResourceCollectionMultiplier(shipType);
  }

  static hasAdjacentControlledPort(
    position: Coordinate,
    gameState: GameState,
    player: string,
  ): boolean {
    return ResourceEngine.hasAdjacentControlledPort(position, gameState, player);
  }

  static processAttackAction(gameState: GameState, action: GameAction) {
    return CombatEngine.processAttackAction(gameState, action);
  }

  // ===== AI METHODS =====

  static createAIPlayer(
    _gameId: string,
    difficulty: "novice" | "pirate" | "captain" | "admiral" = "pirate",
  ): Player {
    return AIEngine.createAIPlayer(_gameId, difficulty);
  }

  static generateAIMove(
    gameState: GameState,
    aiPlayer: Player,
    randomFn: () => number = Math.random,
  ): GameAction | null {
    return AIEngine.generateAIMove(gameState, aiPlayer, randomFn);
  }

  static generateAIDecision(
    gameState: GameState,
    aiPlayer: Player,
    randomFn: () => number = Math.random,
  ): AIDecision {
    return AIEngine.generateAIDecision(gameState, aiPlayer, randomFn);
  }

  // ===== PRACTICE MODE =====

  static createPracticeGame(
    humanPlayer: Player,
    aiDifficulty: "novice" | "pirate" | "captain" | "admiral" = "pirate",
  ): GameState {
    const aiPlayer = AIEngine.createAIPlayer("practice", aiDifficulty);
    const gameState = this.createNewGame(
      [humanPlayer, aiPlayer],
      `practice_${Date.now()}`,
    );

    return {
      ...gameState,
      gameStatus: "active",
      // New practice matches sail under the integrated route rules; saved
      // games keep whatever version they were written with.
      rulesVersion: 2,
    };
  }

  static processAITurn(gameState: GameState): GameState {
    if (gameState.gameStatus === "completed") return gameState;
    const currentPlayer = gameState.players[gameState.currentPlayerIndex];
    if (!currentPlayer?.publicKey.startsWith("AI_")) {
      return gameState;
    }

    const debugMode =
      typeof window !== "undefined" && (window as any).PIR8_DEBUG_AI === true;

    const aiAction = AIEngine.generateAIMove(gameState, currentPlayer);

    if (aiAction) {
      const result = this.processTurnAction(gameState, aiAction);
      if (result.success) {
        if (debugMode) {
          console.log(
            `✅ AI action succeeded: ${aiAction.type}`,
            result.message,
          );
        }
        return this.advanceTurn(result.updatedGameState);
      } else {
        if (debugMode) {
          console.warn(`❌ AI action failed: ${aiAction.type}`, result.message);
        }
        return this.advanceTurn(gameState);
      }
    }

    if (debugMode) {
      console.log("⏭️ AI passes turn (no valid actions found)");
    }
    return this.advanceTurn(gameState);
  }
}
