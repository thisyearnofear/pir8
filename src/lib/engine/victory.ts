import { GameState, Player } from "../../types/game";
import { GameBalance } from "../gameBalance";

export class VictoryEngine {
  static checkGameEnd(gameState: GameState): {
    isGameOver: boolean;
    winner: Player | null;
    updatedGameState: GameState;
  } {
    if (gameState.gameStatus === "completed") {
      const winner = gameState.players.find((p) => p.publicKey === gameState.winner) || null;
      return { isGameOver: true, winner, updatedGameState: gameState };
    }

    const activePlayers = gameState.players.filter(
      (p) => p.isActive && p.ships.some((s) => s.health > 0),
    );

    if (activePlayers.length === 1) {
      const winner = activePlayers[0] || null;
      const updatedGameState: GameState = {
        ...gameState,
        gameStatus: "completed" as const,
        winner: winner?.publicKey,
      };
      return { isGameOver: true, winner, updatedGameState };
    }

    if (activePlayers.length === 0) {
      const updatedGameState: GameState = {
        ...gameState,
        gameStatus: "completed" as const,
        winner: undefined,
      };
      return { isGameOver: true, winner: null, updatedGameState };
    }

    // Named scenarios use their own finish line instead of the ordinary
    // victory/score checks: Blackwater is a fixed-length gold objective.
    if (gameState.scenario?.id === "blackwater") {
      const rounds = gameState.scenario.rounds;
      if (gameState.turnNumber <= rounds) {
        return { isGameOver: false, winner: null, updatedGameState: gameState };
      }
      let best: Player | null = null;
      let tied = false;
      for (const player of gameState.players) {
        if (!best || player.resources.gold > best.resources.gold) {
          best = player;
          tied = false;
        } else if (player.resources.gold === best.resources.gold) {
          tied = true;
        }
      }
      const updatedGameState: GameState = {
        ...gameState,
        gameStatus: "completed" as const,
        winner: tied ? undefined : best?.publicKey,
      };
      return {
        isGameOver: true,
        winner: tied ? null : best,
        updatedGameState,
      };
    }

    for (const player of activePlayers) {
      // Under v2 a wreck is transient salvage, not a holding: a captain who
      // just claimed it cannot ride it to a territory win before it resolves.
      const scored =
        gameState.rulesVersion === 2
          ? {
              ...player,
              controlledTerritories: player.controlledTerritories.filter(
                (coord) => {
                  const [x, y] = coord.split(",").map(Number);
                  if (x === undefined || y === undefined) return true;
                  return gameState.gameMap.cells[x]?.[y]?.type !== "treasure";
                },
              ),
            }
          : player;
      const victory = GameBalance.checkVictoryConditions(
        scored,
        gameState.players,
        gameState.gameMap,
      );
      if (victory.hasWon) {
        const updatedGameState: GameState = {
          ...gameState,
          gameStatus: "completed" as const,
          winner: player.publicKey,
        };
        return { isGameOver: true, winner: player, updatedGameState };
      }
    }

    if (gameState.turnNumber >= GameBalance.MATCH_RULES.maxRounds) {
      const winner = this.determineWinnerByScore(gameState.players, gameState);
      const updatedGameState: GameState = {
        ...gameState,
        gameStatus: "completed" as const,
        winner: winner?.publicKey,
      };
      return { isGameOver: true, winner, updatedGameState };
    }

    return { isGameOver: false, winner: null, updatedGameState: gameState };
  }

  static determineWinnerByScore(
    players: Player[],
    gameState?: GameState,
  ): Player | null {
    if (players.length === 0) return null;

    const turnNumber = gameState?.turnNumber || 0;
    const isSuddenDeath = turnNumber >= GameBalance.MATCH_RULES.suddenDeathRound;
    const avgTerritories =
      players.reduce((sum, p) => sum + p.controlledTerritories.length, 0) /
      players.length;
    const avgShips =
      players.reduce(
        (sum, p) => sum + p.ships.filter((s) => s.health > 0).length,
        0,
      ) / players.length;

    const scoredPlayers = players.map((player) => {
      const activeShips = player.ships.filter((s) => s.health > 0).length;
      const totalShipHealth = player.ships.reduce(
        (sum, s) => sum + s.health,
        0,
      );
      const territories = player.controlledTerritories.length;
      const resources =
        player.resources.gold +
        player.resources.crew * 2 +
        player.resources.cannons * 5;

      let score =
        activeShips * 100 +
        totalShipHealth * 2 +
        territories * 150 +
        resources * 0.5 +
        player.totalScore;

      const territoryGap = avgTerritories - territories;
      const shipGap = avgShips - activeShips;
      if (territoryGap > 0 || shipGap > 0) {
        score += territoryGap * 50 + shipGap * 100;
      }

      if (isSuddenDeath) {
        score =
          activeShips * 150 +
          totalShipHealth * 3 +
          territories * 100 +
          resources;
      }

      return { player, score };
    });

    scoredPlayers.sort((a, b) => b.score - a.score);

    return scoredPlayers[0]?.player || null;
  }

  static resign(gameState: GameState, player: string): GameState {
    const playerIndex = gameState.players.findIndex(
      (p) => p.publicKey === player,
    );
    if (playerIndex === -1) return gameState;

    const updatedPlayers = [...gameState.players];
    const resigningPlayer = updatedPlayers[playerIndex];
    if (!resigningPlayer) return gameState;

    updatedPlayers[playerIndex] = {
      ...resigningPlayer,
      isActive: false,
    };

    const activePlayers = updatedPlayers.filter((p) => p.isActive);

    if (activePlayers.length === 1) {
      const winner = activePlayers[0];
      if (winner) {
        return {
          ...gameState,
          gameStatus: "completed",
          winner: winner.publicKey,
          players: updatedPlayers,
        };
      }
    }

    return {
      ...gameState,
      players: updatedPlayers,
    };
  }

  static shouldResign(player: Player, gameState: GameState): boolean {
    const activePlayers = gameState.players.filter(
      (p) => p.isActive && p.ships.some((s) => s.health > 0),
    );
    if (activePlayers.length < 2) return false;

    const playerShips = player.ships.filter((s) => s.health > 0).length;
    const avgShips =
      activePlayers.reduce(
        (sum, p) => sum + p.ships.filter((s) => s.health > 0).length,
        0,
      ) / activePlayers.length;
    const playerTerritories = player.controlledTerritories.length;
    const avgTerritories =
      activePlayers.reduce(
        (sum, p) => sum + p.controlledTerritories.length,
        0,
      ) / activePlayers.length;

    return (
      playerShips < avgShips * 0.25 && playerTerritories < avgTerritories * 0.25
    );
  }
}
