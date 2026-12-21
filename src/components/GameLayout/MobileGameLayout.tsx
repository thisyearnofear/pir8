/**
 * MobileGameLayout
 * 
 * Mobile-optimized game layout with touch-friendly controls.
 * Features fixed HUD, bottom action bar, and slide-up menu.
 * Following: CLEAN separation, MODULAR architecture, PREVENT BLOAT
 * 
 * @module components/GameLayout
 */

'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import PirateMap from '../PirateMap';
import AIReasoningPanel from '../AIReasoningPanel';
import TerritoryBonusPanel from '../TerritoryBonusPanel';
import GameEventLog from '../GameEventLog';
import ShipActionModal from '../ShipActionModal';
import InstrumentStrip from '../hud/InstrumentStrip';
import VoyageLedger from '../hud/VoyageLedger';
import ActionRail from '../hud/ActionRail';
import MenuDrawer from '../hud/MenuDrawer';
import { useMobileOptimized } from '@/hooks/useMobileOptimized';
import { Haptic } from '@/utils/haptics';
import { GameState, Ship, Player } from '@/types/game';
import { portGold } from '@/lib/engine/weather';
import { blackwaterRoutes, BLACKWATER_TIDE } from '@/lib/blackwater';
import { gambitRouteMarkers, gambitOrderAtCoordinate } from './gambitMarkers';
import { usePirateGameStore } from '@/store/gameStore';

interface MobileGameLayoutProps {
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
  onShipAction: (shipId: string, action: 'move' | 'attack' | 'claim' | 'collect' | 'build') => void;
  onCloseShipActionModal: () => void;
  onEndTurn: () => void;
  onCollectResources: () => Promise<boolean>;
  onScanCoordinate?: (x: number, y: number) => Promise<void>;
  onBuildShip: (shipType: string, portX: number, portY: number) => Promise<boolean>;
  
  // AI Reasoning
  aiReasoning?: any;
  showAIReasoning?: boolean;
  onToggleAIReasoning?: () => void;

  // Lobby/Victory actions
  onNewGame: () => void;
  onReturnToLobby: () => void;
  onPracticeMode: () => void;
  onOpenLeaderboard: () => void;
  onOpenReferral: () => void;

  /** Compact practice controls rendered inside the Voyage ledger. */
  practiceTools?: ReactNode;
}

export function MobileGameLayout({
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
  aiReasoning,
  showAIReasoning,
  onToggleAIReasoning,
  onPracticeMode,
  onOpenLeaderboard: _onOpenLeaderboard,
  onOpenReferral: _onOpenReferral,
  practiceTools,
}: MobileGameLayoutProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<'stats' | 'actions' | 'build' | 'ai'>('stats');
  // Route preview: the destination tapped on the chart but not yet sailed.
  const [routePreview, setRoutePreview] = useState<string | null>(null);
  useEffect(() => {
    setRoutePreview(null);
  }, [gameState.gameId, gameState.turnNumber, selectedShipId, currentPlayerPK]);

  // Captain's Gambit: a tap on a marked destination seals that order for the
  // selected ship (a second tap breaks the seal) — nothing resolves until the
  // console's confirmation.
  const stageGambitOrder = usePirateGameStore((st) => st.stageGambitOrder);
  const unstageGambitOrder = usePirateGameStore((st) => st.unstageGambitOrder);
  const gambitStagedOrders = usePirateGameStore((st) => st.gambitStagedOrders);
  const handleRoutePreview = (coordinate: string | null) => {
    setRoutePreview(coordinate);
    if (!coordinate) return;
    if (gameState.scenario?.id !== 'gambit' || !selectedShipId) return;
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
  const { classes } = useMobileOptimized();

  const isVoyage = gameState.rulesVersion === 2;
  const isScenario = !!gameState.scenario;
  // Captain's Gambit inverts the blackwater rule: the markers are the
  // SELECTED ship's sealed-order targets, empty until a ship is picked.
  const routeOptions = useMemo(() => {
    if (!isVoyage || !isMyTurn || isSpectator) return [];
    if (gameState.scenario?.id === 'gambit') {
      return gambitRouteMarkers(gameState, selectedShipId);
    }
    return !selectedShipId ? blackwaterRoutes(gameState) : [];
  }, [isVoyage, isMyTurn, isSpectator, selectedShipId, gameState]);

  // Paired-order rounds emit many events at once: feed the chart the latest
  // ship_attacked in the log, not whichever event happens to be last.
  const chartEvent = useMemo(() => {
    for (let i = gameState.eventLog.length - 1; i >= 0; i--) {
      if (gameState.eventLog[i]?.type === 'ship_attacked') {
        return gameState.eventLog[i];
      }
    }
    return gameState.eventLog[gameState.eventLog.length - 1] ?? null;
  }, [gameState.eventLog]);

  const allShips = gameState.players
    ? gameState.players.flatMap((p) => p.ships || []).filter((s) => s.health > 0)
    : [];
    
  const selectedShip = selectedShipId ? allShips.find(s => s.id === selectedShipId) : null;
  
  return (
    <div
      className={
        isVoyage
          ? `voyage-table ${classes.container}`
          : `h-dvh flex flex-col bg-[var(--p8-ink)] overflow-hidden ${classes.container}`
      }
      data-scenario={isScenario || undefined}
    >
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

      {/* ===== HELM =====
          v2: the ledger is the whole header. Legacy keeps the instrument
          rail; the scenario orders console replaces the action rail. */}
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

      {!isVoyage && (
      <div className="relative z-40">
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
            setMenuOpen(prev => !prev);
          }}
        />
      </div>
      )}

      {/* ===== MAIN MAP AREA ===== */}
      <div
        className={
          isVoyage
            ? "voyage-water"
            : "flex-1 min-h-0 min-w-0 flex items-center justify-center relative bg-slate-950 overflow-hidden"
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
            // Settlement flourishes are painted at the canonical Blackwater
            // berths — blackwater-only. The broadside closeup is
            // event-driven and plays in the gambit too.
            gameState.scenario?.id === 'blackwater' &&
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

        {/* AI Reasoning Panel (Slide-out) */}
        <AIReasoningPanel
          reasoning={aiReasoning || null}
          isVisible={!!showAIReasoning}
          onClose={onToggleAIReasoning}
          showHints={isPracticeMode}
        />

        {/* Floating Components - Left */}
        {!isVoyage && currentPlayer && !gameState.scenario && (
          <div className="absolute top-2 left-2 z-30 flex flex-col gap-2 max-w-[140px]">
            <GameEventLog events={gameState.eventLog} maxVisible={3} isCompact={true} />
          </div>
        )}

        {/* Territory Bonus - Right */}
        {!isVoyage && currentPlayer && !gameState.scenario && (
          <div className="absolute top-2 right-2 z-30">
            <TerritoryBonusPanel
              player={currentPlayer}
              gameState={gameState}
              isCompact={true}
            />
          </div>
        )}
      </div>

      {/* ===== ACTION RAIL =====
          The same rail as the desktop table — plaque, stowed disposition,
          single End Turn lever. No fork (DESIGN.md §9). */}
      {!isScenario && (
      <div className="relative z-40">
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
      </div>
      )}

      {/* ===== CAPTAIN'S LEDGER =====
          The same drawer as the desktop table — bottom sheet here, starboard
          panel there. One component, no fork. */}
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
      />

    </div>
  );
}

export default MobileGameLayout;
