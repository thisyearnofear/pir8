/**
 * DesktopGameLayout
 *
 * Desktop-optimized game layout with multi-panel design.
 * Features fixed HUD, side panels, floating quick actions, and slide-in menu.
 *
 * @module components/GameLayout
 */

"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import PirateMap from "../PirateMap";
import AIReasoningPanel from "../AIReasoningPanel";
import TerritoryBonusPanel from "../TerritoryBonusPanel";
import GameEventLog from "../GameEventLog";
import ShipActionModal from "../ShipActionModal";
import InstrumentStrip from "../hud/InstrumentStrip";
import VoyageLedger from "../hud/VoyageLedger";
import ActionRail from "../hud/ActionRail";
import MenuDrawer from "../hud/MenuDrawer";
import { Haptic } from "@/utils/haptics";
import { GameState, Ship, Player } from "@/types/game";
import { AIReasoning } from "@/lib/pirateGameEngine";
import { portGold } from "@/lib/engine/weather";
import { blackwaterRoutes, BLACKWATER_TIDE } from "@/lib/blackwater";
import { gambitRouteMarkers, gambitOrderAtCoordinate } from "./gambitMarkers";
import { usePirateGameStore } from "@/store/gameStore";

interface DesktopGameLayoutProps {
  // Game state
  gameState: GameState;

  // Turn state
  isMyTurn: boolean;
  decisionTimeMs: number;
  currentPlayerName: string;

  // Player info
  currentPlayerPK?: string;
  isPracticeMode: boolean;
  currentPlayer: Player | null;
  isSpectator?: boolean;

  // Skill mechanics
  scanChargesRemaining: number;
  speedBonusAccumulated: number;
  averageDecisionTimeMs: number;
  scannedCoordinates: string[];

  // Ship selection
  selectedShipId: string | null;
  shipActionModalShip: Ship | null;

  // Actions
  onCellSelect: (coordinate: string) => void;
  onShipClick: (ship: Ship) => void;
  onShipSelect: (shipId: string | null) => void;
  onShipAction: (
    shipId: string,
    action: "move" | "attack" | "claim" | "collect" | "build",
  ) => void;
  onCloseShipActionModal: () => void;
  onEndTurn: () => void;
  onCollectResources: () => Promise<boolean>;
  onScanCoordinate?: (x: number, y: number) => Promise<void>;
  onBuildShip: (
    shipType: string,
    portX: number,
    portY: number,
  ) => Promise<boolean>;

  // Lobby/Menu actions
  onCreateGame: () => void;
  onQuickStart: () => void;
  onStartGame: () => Promise<void>;
  onJoinGame: (gameId: string) => Promise<boolean>;
  onClearJoinError: () => void;
  onPracticeMode: () => void;

  // Victory actions
  onNewGame: () => void;
  onReturnToLobby: () => void;

  // Loading states
  isCreatingGame: boolean;
  isJoining: boolean;
  joinError?: string;

  // AI Reasoning
  aiReasoning?: AIReasoning | null;
  showAIReasoning?: boolean;
  onToggleAIReasoning?: () => void;

  /** Compact practice controls rendered inside the Voyage ledger. */
  practiceTools?: ReactNode;
}

export function DesktopGameLayout({
  gameState,
  isMyTurn,
  decisionTimeMs,
  currentPlayerName,
  currentPlayerPK,
  isPracticeMode,
  isSpectator,
  currentPlayer,
  scanChargesRemaining,
  speedBonusAccumulated,
  averageDecisionTimeMs,
  scannedCoordinates,
  selectedShipId,
  shipActionModalShip,
  onCellSelect,
  onShipClick,
  onShipSelect,
  onShipAction,
  onCloseShipActionModal,
  onEndTurn,
  onCollectResources,
  onScanCoordinate,
  onBuildShip,
  onCreateGame,
  onQuickStart,
  onStartGame,
  onJoinGame,
  onClearJoinError,
  onPracticeMode,
  // Victory actions (not used in desktop layout but kept for interface consistency)
  // onNewGame,
  // onReturnToLobby,
  isCreatingGame,
  isJoining,
  joinError,
  aiReasoning,
  showAIReasoning,
  onToggleAIReasoning,
  practiceTools,
}: DesktopGameLayoutProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<
    "stats" | "actions" | "build" | "ai"
  >("stats");
  // Route preview: the destination tapped on the chart but not yet sailed.
  const [routePreview, setRoutePreview] = useState<string | null>(null);
  useEffect(() => {
    setRoutePreview(null);
  }, [gameState.gameId, gameState.turnNumber, selectedShipId, currentPlayerPK]);

  // Captain's Gambit: a tap on a marked destination seals that order for the
  // selected ship (a second tap breaks the seal). Nothing resolves until the
  // console's confirmation — the chart is the interface, never a silent commit.
  const stageGambitOrder = usePirateGameStore((st) => st.stageGambitOrder);
  const unstageGambitOrder = usePirateGameStore((st) => st.unstageGambitOrder);
  const gambitStagedOrders = usePirateGameStore((st) => st.gambitStagedOrders);
  const handleRoutePreview = (coordinate: string | null) => {
    setRoutePreview(coordinate);
    if (!coordinate) return;
    if (gameState.scenario?.id !== "gambit" || !selectedShipId) return;
    const opt = gambitOrderAtCoordinate(gameState, selectedShipId, coordinate);
    if (!opt) return;
    const staged = gambitStagedOrders[selectedShipId];
    if (
      staged &&
      staged.kind === opt.kind &&
      staged.coordinate === opt.coordinate &&
      staged.targetShipId === opt.targetShipId
    ) {
      unstageGambitOrder(selectedShipId);
      return;
    }
    stageGambitOrder({
      shipId: selectedShipId,
      kind: opt.kind,
      ...(opt.coordinate ? { coordinate: opt.coordinate } : {}),
      ...(opt.targetShipId ? { targetShipId: opt.targetShipId } : {}),
    });
  };

  const isVoyage = gameState.rulesVersion === 2;
  const isScenario = !!gameState.scenario;
  // Route offers only while the helm is free: the captain's turn, no ship
  // already selected (a picked frigate takes the real order vocabulary).
  // Captain's Gambit inverts that: the markers are the SELECTED ship's
  // sealed-order targets, empty until a ship is picked.
  const routeOptions = useMemo(() => {
    if (!isVoyage || !isMyTurn || isSpectator) return [];
    if (gameState.scenario?.id === "gambit") {
      return gambitRouteMarkers(gameState, selectedShipId);
    }
    return !selectedShipId ? blackwaterRoutes(gameState) : [];
  }, [isVoyage, isMyTurn, isSpectator, selectedShipId, gameState]);

  // A paired-order round emits many events at once (movement, fire, claims,
  // settlement): the chart cinematic keys on ship_attacked, so feed it the
  // latest attack in the log rather than whichever event happens to be last.
  // Non-attack events are ignored by the chart either way.
  const chartEvent = useMemo(() => {
    for (let i = gameState.eventLog.length - 1; i >= 0; i--) {
      if (gameState.eventLog[i]?.type === "ship_attacked") {
        return gameState.eventLog[i];
      }
    }
    return gameState.eventLog[gameState.eventLog.length - 1] ?? null;
  }, [gameState.eventLog]);

  const allShips = gameState.players
    ? gameState.players
        .flatMap((p) => p.ships || [])
        .filter((s) => s.health > 0)
    : [];
  const selectedShip = selectedShipId
    ? allShips.find((s) => s.id === selectedShipId)
    : null;

  return (
    <>
      {/* Ship Action Modal */}
      {shipActionModalShip && (
        <ShipActionModal
          ship={shipActionModalShip}
          isOpen={true}
          onClose={onCloseShipActionModal}
          onAction={(action) => onShipAction(shipActionModalShip.id, action)}
          canCollect={gameState.rulesVersion !== 2}
        />
      )}

      {/* ===== DESKTOP GAME LAYOUT =====
          v2 voyages are the living miniature sea: helm + water + orders, no
          instrument rail, side panels or hint row. Legacy keeps its table. */}
      <div
        className={
          isVoyage
            ? "voyage-table"
            : "h-dvh flex flex-col bg-[var(--p8-ink)]"
        }
        data-scenario={isScenario || undefined}
      >
        {isVoyage && (
          <VoyageLedger
            gameState={gameState}
            currentPlayer={currentPlayer}
            isMyTurn={isMyTurn}
            isPracticeMode={isPracticeMode}
            isSpectator={isSpectator}
            scannedCoordinates={scannedCoordinates}
            selectedShipId={selectedShipId}
            practiceTools={practiceTools}
            preview={routePreview}
            onPreview={handleRoutePreview}
            onOpenMenu={() => setMenuOpen(true)}
            routeOptions={routeOptions}
          />
        )}

        {/* ===== INSTRUMENT STRIP =====
            The brass rail at the table's edge: helm, weather, stores, log.
            Same instrument on every screen size (DESIGN.md §9). */}
        {!isVoyage && (
        <InstrumentStrip
          isMyTurn={isMyTurn}
          currentPlayerName={currentPlayerName}
          decisionTimeMs={decisionTimeMs}
          turnNumber={gameState.turnNumber}
          playerCount={gameState.players.length}
          weather={gameState.globalWeather}
          resources={currentPlayer?.resources ?? null}
          isPracticeMode={isPracticeMode}
          rulesVersion={gameState.rulesVersion}
          scenario={!!gameState.scenario}
          isSpectator={isSpectator}
          menuOpen={menuOpen}
          onToggleMenu={() => {
            Haptic.light();
            setMenuOpen(!menuOpen);
          }}
        />
        )}

        {/* ===== MAIN CONTENT - THE WATER =====
            v2 fills a container-typed sea cell with a stable square board;
            legacy keeps its padded chart area and floating panels. */}
        <div
          className={
            isVoyage
              ? "voyage-water"
              : "flex-1 min-h-0 min-w-0 flex items-center justify-center p-4 relative overflow-hidden"
          }
          style={isVoyage ? undefined : { containerType: 'size' }}
        >
          <PirateMap
            gameMap={gameState.gameMap}
            ships={allShips}
            players={gameState.players}
            onCellSelect={onCellSelect}
            onShipClick={onShipClick}
            isMyTurn={isMyTurn}
            selectedShipId={selectedShipId || undefined}
            currentPlayerPK={currentPlayerPK}
            scannedCoordinates={scannedCoordinates}
            turnNumber={gameState.turnNumber}
            weather={gameState.globalWeather}
            lastEvent={chartEvent}
            portRate={portGold(
              isPracticeMode || gameState.rulesVersion === 2 ? gameState.globalWeather : null,
            )}
            voyage={isVoyage}
            blackwater={isScenario && isPracticeMode && !isSpectator}
            receipt={
              // The settlement flourishes are painted at the canonical
              // Blackwater berths — they stay blackwater-only. The broadside
              // closeup is event-driven and plays in the gambit too.
              gameState.scenario?.id === "blackwater" &&
              isPracticeMode &&
              !isSpectator
                ? gameState.lastIncome?.[BLACKWATER_TIDE]
                : undefined
            }
            routeOptions={routeOptions}
            routePreview={routePreview}
            onPreview={handleRoutePreview}
            fitTable
          />

          {/* AI Reasoning Panel */}
          <AIReasoningPanel
            reasoning={aiReasoning || null}
            isVisible={!!showAIReasoning}
            onClose={onToggleAIReasoning}
            showHints={isPracticeMode}
          />

          {/* LEFT SIDE PANELS — v2 stows the floating panels entirely */}
          {!isVoyage && currentPlayer && !gameState.scenario && (
            <div className="absolute top-4 left-4 z-30 flex flex-col gap-3 max-w-xs">
              <GameEventLog
                events={gameState.eventLog}
                maxVisible={4}
                isCompact={true}
              />
            </div>
          )}

          {/* TERRITORY BONUS PANEL */}
          {!isVoyage && currentPlayer && !gameState.scenario && (
            <div className="absolute top-4 right-4 z-30">
              <TerritoryBonusPanel
                player={currentPlayer}
                gameState={gameState}
                isCompact={true}
              />
            </div>
          )}
        </div>

        {/* ===== ACTION RAIL =====
            The near edge of the table: selected-ship plaque, disposition
            instruments, and the single End Turn lever (DESIGN.md §8.3).
            Ordinary v2 keeps it; the scenario orders console replaces it. */}
        {!isScenario && (
        <ActionRail
          isSpectator={isSpectator}
          selectedShip={selectedShip ?? null}
          onShipPlaqueClick={() => {
            if (selectedShip) {
              Haptic.light();
              onShipClick(selectedShip);
            }
          }}
          fleetCount={isSpectator ? allShips.length : (currentPlayer?.ships.filter((s) => s.health > 0).length ?? 0)}
          territoryCount={isSpectator ? gameState.players.reduce((n, p) => n + (p.controlledTerritories?.length ?? 0), 0) : (currentPlayer?.controlledTerritories.length ?? 0)}
          isMyTurn={isMyTurn}
          onEndTurn={() => {
            Haptic.heavy();
            onEndTurn();
          }}
        />
        )}

        {/* Keyboard Shortcuts Hint — inside the token system, stowed on narrow tables */}
        {!isVoyage && (
        <div className="p8-keyhints p8-stow-sm">
          <span><kbd>E</kbd> End Turn</span>
          {!isPracticeMode && <span><kbd>C</kbd> Collect</span>}
          <span><kbd>T</kbd> Chart view</span>
          <span><kbd>Esc</kbd> Deselect</span>
        </div>
        )}

        {/* ===== CAPTAIN'S LEDGER =====
            One drawer for every screen — bottom sheet narrow, starboard
            panel wide. Panels inside migrate to the token system by slice. */}
        <MenuDrawer
          open={menuOpen}
          onClose={() => setMenuOpen(false)}
          activeTab={activeTab}
          onTabChange={setActiveTab}
          gameState={gameState}
          currentPlayer={currentPlayer}
          isMyTurn={isMyTurn}
          isPracticeMode={isPracticeMode}
          decisionTimeMs={decisionTimeMs}
          scanChargesRemaining={scanChargesRemaining}
          speedBonusAccumulated={speedBonusAccumulated}
          averageDecisionTimeMs={averageDecisionTimeMs}
          scannedCoordinates={scannedCoordinates}
          selectedShipId={selectedShipId}
          onShipSelect={onShipSelect}
          onShipAction={onShipAction}
          onEndTurn={onEndTurn}
          onCollectResources={onCollectResources}
          onScanCoordinate={onScanCoordinate}
          onBuildShip={onBuildShip}
          onPracticeMode={onPracticeMode}
          onToggleAIReasoning={onToggleAIReasoning}
          onCreateGame={onCreateGame}
          onQuickStart={onQuickStart}
          onStartGame={onStartGame}
          onJoinGame={onJoinGame}
          isCreatingGame={isCreatingGame}
          isJoining={isJoining}
          joinError={joinError}
          onClearJoinError={onClearJoinError}
        />
      </div>
    </>
  );
}

export default DesktopGameLayout;
