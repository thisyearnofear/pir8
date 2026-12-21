"use client";

import {
  useState,
  useEffect,
  useMemo,
  useCallback,
  useRef,
} from "react";
import { useSearchParams } from "next/navigation";
import { markGameShellMounted } from "@/lib/startupDiagnostics";
import { isValidBlackwaterDay } from "@/lib/blackwater";
import { isValidGambitForecast, type GambitForecastId } from "@/lib/captainsGambit";
import { useSafeWallet } from "@/components/SafeWalletProvider";
import { 
  useAIBattleState, 
  useMatchState, 
  usePlayerState, 
  useActionState, 
  usePracticeState 
} from "@/store/gameStore";
import { useViralSystem as _useViralSystem } from "@/hooks/useViralSystem";
import { usePrivacySimulation } from "@/hooks/usePrivacySimulation";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import GameContainer from "@/components/GameContainer";
import { ManualSyncButton } from "@/components/ManualSyncButton";
import { GameSyncStatus } from "@/components/GameSyncRecovery";
import AIStreamPanel from "@/components/AIStreamPanel";
import {
  LeakageMeter,
} from "@/components/privacy";
import AIBattleErrorBoundary from "@/components/AIBattleErrorBoundary";
import AIBattleControls from "@/components/AIBattleControls";
import { Ship } from "@/types/game";
import { Icon } from "@/components/ui/Icon";
import { GameBalance } from "@/lib/gameBalance";
import PracticeModeBanner from "@/components/modals/PracticeModeBanner";
import GameHeader from "@/components/GameHeader";
import EmptyStateView from "@/components/EmptyStateView";
import { GameProvider } from "@/contexts/GameContext";
import { useIncomingChallenge } from "@/hooks/useIncomingChallenge";
import { usePracticeModeController } from "@/hooks/usePracticeModeController";
import { useMatchFlowController } from "@/hooks/useMatchFlowController";
import { useEntryController } from "@/hooks/useEntryController";
import { useSpectatorController } from "@/hooks/useSpectatorController";
import { useChallengeController } from "@/hooks/useChallengeController";
import { useNotificationController } from "@/hooks/useNotificationController";
import { useOnChainActions, usePirateGameStore } from "@/store/gameStore";
import { useMatchSound } from "@/hooks/useMatchSound";
import { ModalLayer } from "@/components/ModalLayer";
import { NotificationLayer } from "@/components/NotificationLayer";

export default function GameShell() {
  const walletContext = useSafeWallet();
  const { publicKey } = walletContext;
  const wallet = walletContext;
  const { gameState, gameMode } = useMatchState();
  const { isMyTurn, getAllShips } = usePlayerState();
  const { 
    selectedShipId, 
    selectShip, 
    moveShip, 
    attackWithShip, 
    claimTerritory, 
    collectResources 
  } = useActionState();
  const {
    startPracticeGame,
    startBlackwater,
    startGambit,
    makePracticeMove,
    makePracticeAttack,
    makePracticeClaim,
    exitPracticeMode
  } = usePracticeState();
  
  const {
    startAIvsAIGame,
    isAIvsAIMode,
    setPlaybackSpeed,
    getPlaybackSpeed,
    setAIDecisionCallback,
    aiReasoningHistory,
    currentAIReasoning,
  } = useAIBattleState();

  const {
    joinGame,
    findOrCreateGame,
  } = useOnChainActions();

  const isPracticeMode = gameMode === "practice";
  const [_shipActionModalShip, setShipActionModalShip] = useState<Ship | null>(
    null,
  );
  const [expandedPanel, setExpandedPanel] = useState<"leakage" | "ai" | null>(
    "ai",
  );

  const {
    showModeSelect,
    setShowModeSelect,
    showPracticeMenu,
    setShowPracticeMenu,
    showAIBattleModal,
    setShowAIBattleModal,
    handledIncomingChallenge,
    setHandledIncomingChallenge,
    showOnboarding,
    dismissOnboarding,
    openModeSelect: _openModeSelect,
    openPracticeMenu,
    openAIBattleModal,
  } = useEntryController();

  const {
    showSpectatorMode,
    openSpectatorMode,
    closeSpectatorMode,
  } = useSpectatorController();

  const {
    error,
    showMessage,
    clearError,
    setMessage,
    handleGameEvent,
    handleGameError,
  } = useNotificationController();

  const getCurrentPlayer = useCallback(() => {
    if (!gameState?.players) return null;
    if (isPracticeMode) {
      return (
        gameState.players.find((p: any) => !p.publicKey.startsWith("AI_")) ||
        null
      );
    }
    if (!publicKey) return null;
    return (
      gameState.players.find(
        (p: any) => p.publicKey === publicKey.toString(),
      ) || null
    );
  }, [gameState?.players, isPracticeMode, publicKey]);

  const {
    socialModal,
    viralSystem,
    handleViralShare,
    openSocialModal,
    closeSocialModal,
  } = useChallengeController({
    // Scenarios own their outcome/share — generic viral achievements are
    // never enqueued on a scripted chart.
    gameState: gameState?.scenario ? null : gameState,
    currentPlayer: getCurrentPlayer(),
    isPracticeMode,
    handleGameEvent,
  });

  const getCurrentPlayerKey = useMemo(() => {
    if (isPracticeMode) {
      const humanPlayer = gameState?.players?.find(
        (p: any) => !p.publicKey.startsWith("AI_"),
      );
      return humanPlayer?.publicKey;
    }
    return publicKey?.toString();
  }, [gameState?.players, publicKey, isPracticeMode]);

  // Match audio lives above the responsive split: one AudioContext, unlocked
  // by the first real gesture, silent for spectators/AI-only seats.
  const scannedCoordinates = usePirateGameStore((s) => s.scannedCoordinates);
  useMatchSound(gameState, getCurrentPlayerKey, scannedCoordinates);

  const privacySim = usePrivacySimulation({ enabled: isPracticeMode });
  const { updateLeakage } = privacySim;

  useEffect(() => {
    markGameShellMounted();
  }, []);

  useEffect(() => {
    if (isPracticeMode && gameState?.players) {
      const humanPlayer = gameState.players.find(
        (p: any) => !p.publicKey.startsWith("AI_"),
      );
      if (humanPlayer) {
        const recentActions = (gameState as any).recentActions || [];
        updateLeakage(gameState, humanPlayer, recentActions);
      }
    }
  }, [gameState, isPracticeMode, updateLeakage]);

  const {
    handleCollectResources,
    handleNewGame,
    handleReturnToLobby,
    handleCreateGame,
    handleModeSelected,
    handleJoinGame,
  } = useMatchFlowController({
    publicKey,
    wallet,
    gameId: gameState?.gameId,
    collectResources,
    findOrCreateGame,
    joinGame,
    handleGameEvent,
    handleGameError,
    setShowModeSelect,
  });

  const {
    handleStartPractice,
    handleStartAIBattle,
    handlePracticeMove,
    handlePracticeAttack,
    handlePracticeClaim,
  } = usePracticeModeController({
    publicKey,
    startPracticeGame,
    startAIvsAIGame,
    makePracticeMove,
    makePracticeAttack,
    makePracticeClaim,
    isAIvsAIMode,
    setAIDecisionCallback,
    setShowPracticeMenu,
    handleGameEvent,
  });

  // Hero CTA sails immediately at pirate difficulty: one click to a board.
  // The difficulty menu stays available via the secondary cards.
  const handleInstantPractice = useCallback(() => {
    handleStartPractice("pirate");
  }, [handleStartPractice]);

  // First-visit front door: one click straight into a pirate-vs-captain
  // duel at modal-default settings — no picker, no setup.
  const handleInstantWatch = useCallback(() => {
    handleStartAIBattle("pirate", "captain", 1);
  }, [handleStartAIBattle]);

  // Observer conversion: from the AI demo straight to the helm. Exiting
  // clears the demo game, then instant practice deals a fresh board.
  const handleTakeHelm = useCallback(() => {
    exitPracticeMode();
    handleStartPractice("pirate");
  }, [exitPracticeMode, handleStartPractice]);

  // Battle of Blackwater: deal the scenario inside this GameShell. Also
  // honours a valid incoming ?voyage=blackwater[&day=YYYY-MM-DD] link once —
  // exiting the match never re-enters it on a remount.
  const handleStartBlackwater = useCallback(
    (day?: string) => {
      if (day && !isValidBlackwaterDay(day)) {
        handleGameError(new Error(`Unknown voyage day: ${day}`), "chart");
        return;
      }
      // No exitPracticeMode() here: scenario saves are skipped, so the
      // player's ordinary skirmish save survives underneath the voyage.
      startBlackwater(day);
    },
    [startBlackwater, handleGameError],
  );

  // Captain's Gambit: deal the paired-orders encounter inside this
  // GameShell. Same save-sparing rule as Blackwater — the ordinary skirmish
  // save survives underneath the voyage.
  const handleStartGambit = useCallback(
    (opts?: { forecast?: GambitForecastId }) => {
      if (opts?.forecast && !isValidGambitForecast(opts.forecast)) {
        handleGameError(new Error("Unknown voyage forecast"), "chart");
        return;
      }
      startGambit(opts);
    },
    [startGambit, handleGameError],
  );

  const searchParams = useSearchParams();
  const voyageHandledRef = useRef(false);
  useEffect(() => {
    if (voyageHandledRef.current) return;
    if (searchParams.get("voyage") !== "blackwater") return;
    // Consume the link before checking state so a provider remount after
    // the match (or a later exit) cannot re-launch it.
    voyageHandledRef.current = true;
    const dayParam = searchParams.get("day");
    if (dayParam === "") {
      // An empty `day=` is malformed, not canonical — refuse the voyage.
      handleGameError(new Error("Unknown voyage day"), "chart");
      return;
    }
    const day = dayParam ?? undefined;
    // Strip only the voyage params, preserving anything else on the URL.
    const url = new URL(window.location.href);
    url.searchParams.delete("voyage");
    url.searchParams.delete("day");
    window.history.replaceState(null, "", url.pathname + url.search + url.hash);
    if (day && !isValidBlackwaterDay(day)) {
      handleGameError(new Error(`Unknown voyage day: ${day}`), "chart");
      return;
    }
    // Never hijack a match already in progress.
    if (gameState) return;
    startBlackwater(day);
  }, [searchParams, gameState, startBlackwater, handleGameError]);

  // Captain's Gambit: honours a valid ?voyage=gambit[&forecast=id] link
  // once. Shares the blackwater handled-ref so the two voyages can never
  // double-fire into each other.
  useEffect(() => {
    if (voyageHandledRef.current) return;
    if (searchParams.get("voyage") !== "gambit") return;
    // Consume the link before checking state so a provider remount after
    // the match (or a later exit) cannot re-launch it.
    voyageHandledRef.current = true;
    const forecastParam = searchParams.get("forecast");
    // Strip only the voyage params, preserving anything else on the URL.
    const url = new URL(window.location.href);
    url.searchParams.delete("voyage");
    url.searchParams.delete("forecast");
    url.searchParams.delete("seed");
    window.history.replaceState(null, "", url.pathname + url.search + url.hash);
    // An empty or unknown `forecast=` is malformed, not canonical — refuse
    // the voyage rather than silently dealing the scripted chart.
    if (forecastParam !== null && !isValidGambitForecast(forecastParam)) {
      handleGameError(
        new Error(
          forecastParam === ""
            ? "Unknown voyage forecast"
            : `Unknown voyage forecast: ${forecastParam}`,
        ),
        "chart",
      );
      return;
    }
    // Never hijack a match already in progress.
    if (gameState) return;
    // A challenge link may pin the exact deal: same chart, same rival dice.
    // A malformed seed is not canonical — refuse the voyage rather than
    // silently dealing a different match than the challenger played.
    const seedParam = searchParams.get("seed");
    let seed: number | undefined;
    if (seedParam !== null) {
      const parsed = Number(seedParam);
      if (!Number.isFinite(parsed)) {
        handleGameError(
          new Error(`Unknown voyage seed: ${seedParam}`),
          "chart",
        );
        return;
      }
      seed = Math.floor(parsed);
    }
    startGambit({
      forecast: forecastParam ?? undefined,
      ...(seed !== undefined ? { seed } : {}),
    });
  }, [searchParams, gameState, startGambit, handleGameError]);

  // Scenario endings stay inside the scenario: Play again deals the same
  // chart (a fresh seed for the gambit, the same day for Blackwater), and
  // returning to harbor exits practice cleanly.
  const scenario = gameState?.scenario;
  const isScenario = !!scenario;
  // An active rules-v2 match is the whole table: hide the page header and
  // practice banner so nothing covers the chart.
  const isVoyageActive =
    !!gameState &&
    gameState.rulesVersion === 2 &&
    gameState.gameStatus === "active";
  const onVictoryNewGame =
    scenario?.id === "gambit"
      ? () => {
          // Battle again deals a FRESH seed under the same forecast — never
          // a replay of the same script.
          startGambit({ forecast: scenario.forecast });
        }
      : scenario?.id === "blackwater"
        ? () => {
            startBlackwater(scenario.day);
          }
        : handleNewGame;
  const onVictoryReturnToLobby = isScenario
    ? exitPracticeMode
    : handleReturnToLobby;

  // v2 matches take the whole table: no banner, no fixed privacy/AI panels —
  // the diagnostics fold into a disclosure inside the logbook instead.
  const practiceTools =
    isPracticeMode && !isAIvsAIMode ? (
      <span className="inline-flex flex-col items-stretch gap-2">
        <span className="inline-flex items-center gap-2">
          <button
            onClick={(e) => {
              // The dossier opens over the logbook — close it first.
              e.currentTarget.closest("dialog")?.close();
              privacySim.showDossier();
            }}
            aria-label="Open practice dossier"
            title="Practice dossier"
            className="rounded border border-[var(--p8-brass-line)] bg-[var(--p8-deep)] p-2 text-[var(--p8-vellum-dim)] hover:border-[var(--p8-brass)] hover:text-[var(--p8-vellum)]"
          >
            <Icon name="log" size={14} />
          </button>
          <button
            onClick={exitPracticeMode}
            className="rounded border border-[var(--p8-brass-line)] bg-[var(--p8-deep)] px-3 py-2 text-[11px] uppercase tracking-wide text-[var(--p8-vellum)] hover:border-[var(--p8-brass)]"
          >
            Exit practice
          </button>
        </span>
        {gameState?.rulesVersion === 2 && !gameState?.scenario && (
          <details className="voyage-diagnostics">
            <summary aria-label="Practice diagnostics">
              Diagnostics
            </summary>
            <div className="mt-2 space-y-2">
              {privacySim.leakageReport && (
                <LeakageMeter
                  report={privacySim.leakageReport}
                  isGhostFleetActive={
                    privacySim.ghostFleetStatus?.isActive || false
                  }
                  ghostFleetCharges={
                    privacySim.ghostFleetStatus?.chargesRemaining || 0
                  }
                  isExpanded={expandedPanel === "leakage"}
                  onToggle={() =>
                    setExpandedPanel(
                      expandedPanel === "leakage" ? null : "leakage",
                    )
                  }
                />
              )}
              <AIStreamPanel
                history={aiReasoningHistory}
                isExpanded={expandedPanel === "ai"}
                onToggle={() =>
                  setExpandedPanel(expandedPanel === "ai" ? null : "ai")
                }
              />
            </div>
          </details>
        )}
      </span>
    ) : undefined;

  useIncomingChallenge({
    handledIncomingChallenge,
    publicKey,
    wallet,
    setHandledIncomingChallenge,
    setJoinError: (err) => err && handleGameError(new Error(err), "joining challenge"),
    setShowAIBattleModal,
    setShowPracticeMenu,
    handleGameEvent,
    handleJoinGame,
  });

  const handleCellSelect = useCallback(async (coordinate: string) => {
    const playerKey = getCurrentPlayerKey;
    if (!playerKey || !gameState?.players || !isMyTurn(playerKey)) return;

    if (isPracticeMode) {
      if (selectedShipId) {
        // Captain's Gambit never moves through the sequential practice
        // action — a tap on unmarked water is not an order, so say so
        // instead of evaporating.
        if (gameState?.scenario?.id === "gambit") {
          handleGameEvent(
            "No route leads there — tap a marked destination to seal the order.",
          );
          return;
        }
        const success = await handlePracticeMove(selectedShipId, coordinate);
        if (success) {
          handleGameEvent("Ship moved successfully!");
        }
      } else {
        const humanPlayer = gameState.players.find(
          (p: any) => !p.publicKey.startsWith("AI_"),
        );
        const myShips =
          humanPlayer?.ships?.filter(
            (ship: any) =>
              ship.position.x + "," + ship.position.y === coordinate,
          ) || [];

        if (myShips.length > 0) {
          selectShip(myShips[0]?.id || null);
          handleGameEvent(`${myShips[0]?.type} selected`);
        }
      }
      return;
    }

    if (!publicKey || !wallet) return;

    if (selectedShipId) {
      const [x, y] = coordinate.split(",").map(Number);
      const success = await moveShip(
        Number(gameState!.gameId),
        selectedShipId,
        x ?? 0,
        y ?? 0,
        wallet,
      );
      if (success) {
        handleGameEvent("Ship moved successfully!");
      }
    } else {
      const myShips = getAllShips().filter(
        (ship: any) =>
          ship.id.startsWith(publicKey.toString()) &&
          ship.position.x + "," + ship.position.y === coordinate,
      );

      if (myShips.length > 0) {
        selectShip(myShips[0]?.id || null);
        handleGameEvent(`${myShips[0]?.type} selected`);
      }
    }
  }, [
    getCurrentPlayerKey,
    gameState,
    isMyTurn,
    isPracticeMode,
    selectedShipId,
    handlePracticeMove,
    handleGameEvent,
    selectShip,
    publicKey,
    wallet,
    moveShip,
    getAllShips,
  ]);

  const handleShipAction = useCallback(async (
    shipId: string,
    action: "move" | "attack" | "claim" | "collect" | "build",
  ) => {
    const playerKey = getCurrentPlayerKey;
    if (!playerKey || !gameState || !isMyTurn(playerKey)) return;

    if (isPracticeMode) {
      switch (action) {
        case "move": {
          handleGameEvent("Select a destination for your ship on the map");
          setShipActionModalShip(null);
          break;
        }
        case "attack": {
          const humanPlayer = gameState.players.find(
            (p: any) => !p.publicKey.startsWith("AI_"),
          );
          const myShips = humanPlayer?.ships || [];
          const selectedShip = myShips.find((s: any) => s.id === shipId) as
            | Ship
            | undefined;
          if (selectedShip) {
            const range = GameBalance.SHIP_BALANCE[selectedShip.type].range;
            const nearbyEnemies = getAllShips().filter(
              (ship: any) =>
                ship.id.startsWith("AI_") &&
                ship.health > 0 &&
                Math.sqrt(
                  Math.pow(ship.position.x - selectedShip.position.x, 2) +
                    Math.pow(ship.position.y - selectedShip.position.y, 2),
                ) <=
                  range * 1.5,
            );

            if (nearbyEnemies.length > 0) {
              const success = await handlePracticeAttack(
                shipId,
                nearbyEnemies[0]?.id || "",
              );
              if (success) {
                handleGameEvent("⚔️ Attack launched!");
              }
            } else {
              handleGameEvent(
                "No enemy ships in range. Move closer to attack.",
              );
            }
          }
          break;
        }
        case "claim": {
          const success = await handlePracticeClaim(shipId);
          if (success) {
            handleGameEvent("🏴‍☠️ Territory claimed!");
          }
          break;
        }
        case "collect":
          handleGameEvent(
            "💎 Resources auto-collected at turn end in practice mode",
          );
          break;
        case "build":
          handleGameEvent(
            "🛠️ Ship building: Select water near controlled port",
          );
          break;
      }
      setShipActionModalShip(null);
      return;
    }

    if (!wallet) return;

    switch (action) {
      case "move":
        handleGameEvent("Select a destination for your ship on the map");
        setShipActionModalShip(null);
        break;
      case "attack": {
        const myShipsOnChain = getAllShips().filter((s: any) =>
          s.id.startsWith(publicKey!.toString()),
        );
        const selectedShipOnChain = myShipsOnChain.find(
          (s: any) => s.id === shipId,
        ) as Ship | undefined;
        if (selectedShipOnChain) {
          const range =
            GameBalance.SHIP_BALANCE[selectedShipOnChain.type].range;
          const nearbyEnemies = getAllShips().filter(
            (ship: any) =>
              !ship.id.startsWith(publicKey!.toString()) &&
              ship.health > 0 &&
              Math.sqrt(
                Math.pow(ship.position.x - selectedShipOnChain.position.x, 2) +
                  Math.pow(ship.position.y - selectedShipOnChain.position.y, 2),
              ) <=
                range * 1.5,
          );

          if (nearbyEnemies.length > 0) {
            const success = await attackWithShip(
              Number(gameState!.gameId),
              shipId,
              nearbyEnemies[0]?.id || "",
              wallet,
            );
            if (success) {
              handleGameEvent("⚔️ Attack launched!");
            }
          } else {
            handleGameEvent("No enemy ships in range. Move closer to attack.");
          }
        }
        break;
      }
      case "claim": {
        const success = await claimTerritory(
          Number(gameState!.gameId),
          shipId,
          wallet,
        );
        if (success) {
          handleGameEvent("🏴‍☠️ Territory claimed!");
        }
        break;
      }
      case "collect": {
        if (gameState.rulesVersion === 2) {
          handleGameEvent("💎 Routes pay at round's end — no need to collect");
          break;
        }
        const collectSuccess = await handleCollectResources();
        if (collectSuccess) {
          handleGameEvent("💎 Resources collected!");
        }
        break;
      }
      case "build":
        handleGameEvent("🛠️ Ship building: Select water near controlled port");
        break;
    }
    setShipActionModalShip(null);
  }, [
    getCurrentPlayerKey,
    gameState,
    isMyTurn,
    isPracticeMode,
    handleGameEvent,
    getAllShips,
    handlePracticeAttack,
    handlePracticeClaim,
    wallet,
    publicKey,
    attackWithShip,
    claimTerritory,
    handleCollectResources,
  ]);

  const handleShipClick = useCallback(async (ship: Ship) => {
    const playerKey = getCurrentPlayerKey;
    if (!playerKey || !isMyTurn(playerKey)) return;

    if (isPracticeMode) {
      // Tapping an enemy is an attack order, not a selection: route it at
      // the tapped ship so a click in ambush range always lands a blow.
      // Round-2 playtest: these taps evaporated without a word.
      if (ship.id.startsWith("AI_")) {
        // Captain's Gambit seals every order in the console — a tap on the
        // rival is never a silent broadside outside the paired reveal.
        if (gameState?.scenario?.id === "gambit") {
          handleGameEvent("Orders are sealed in the console below the chart.");
          return;
        }
        const humanPlayer = gameState?.players.find(
          (p: any) => !p.publicKey.startsWith("AI_"),
        );
        const attacker =
          (selectedShipId
            ? humanPlayer?.ships?.find((s: any) => s.id === selectedShipId)
            : undefined) ||
          humanPlayer?.ships?.find((s: any) => s.health > 0);
        if (!attacker) {
          handleGameEvent(
            "Select one of your ships first, then tap an enemy to strike.",
          );
          return;
        }
        const range = GameBalance.SHIP_BALANCE[attacker.type].range;
        const dist = Math.sqrt(
          Math.pow(ship.position.x - attacker.position.x, 2) +
            Math.pow(ship.position.y - attacker.position.y, 2),
        );
        if (dist > range * 1.5) {
          handleGameEvent("Out of range — sail closer to strike.");
          return;
        }
        const success = await handlePracticeAttack(attacker.id, ship.id);
        if (success) {
          handleGameEvent("⚔️ Attack launched!");
        }
        // Engine rejections toast their reason from the slice.
        return;
      }
      selectShip(ship.id);
      setShipActionModalShip(ship);
      return;
    }

    if (!publicKey) return;
    if (!ship.id.startsWith(publicKey.toString())) return;

    selectShip(ship.id);
    setShipActionModalShip(ship);
  }, [getCurrentPlayerKey, isMyTurn, isPracticeMode, selectShip, publicKey, gameState, selectedShipId, handlePracticeAttack, handleGameEvent]);

  return (
    <ErrorBoundary>
      <ModalLayer
        // Clean-link direct joins (e.g. ?voyage=blackwater) must not sit
        // under the onboarding modal.
        // First-run modal stays off the harbor title, scenarios and AI watch;
        // it belongs over a real practice board only.
        showOnboarding={showOnboarding && !!gameState && !isScenario && !isAIvsAIMode}
        onDismissOnboarding={dismissOnboarding}
        currentViralEvent={isScenario ? null : viralSystem.currentEvent}
        onViralShare={handleViralShare}
        onDismissViralEvent={viralSystem.dismissCurrentEvent}
        isPracticeMode={isPracticeMode}
        socialModal={socialModal}
        onCloseSocialModal={closeSocialModal}
        gameId={gameState?.gameId}
        showAIBattleModal={showAIBattleModal}
        onCloseAIBattleModal={() => setShowAIBattleModal(false)}
        onStartAIBattle={handleStartAIBattle}
        showModeSelect={showModeSelect}
        onCloseModeSelect={() => setShowModeSelect(false)}
        onModeSelected={handleModeSelected}
        showPracticeMenu={showPracticeMenu}
        onClosePracticeMenu={() => setShowPracticeMenu(false)}
        onStartPractice={handleStartPractice}
        gameStateExists={!!gameState}
        privacySim={privacySim}
        showSpectatorMode={showSpectatorMode}
        onCloseSpectatorMode={closeSpectatorMode}
        onJoinGame={handleJoinGame}
      />

      <NotificationLayer
        error={error}
        showMessage={showMessage}
        onClearError={clearError}
        onClearMessage={() => setMessage(null)}
      />

      {/* Fixed privacy/AI overlays stay off the v2 table — the same panels
          live behind a disclosure in the logbook (practiceTools above). */}
      {(isPracticeMode || isAIvsAIMode) && !isScenario && !isVoyageActive && (
        <div className="fixed top-20 right-4 z-privacy-panel w-80 space-y-3">
          {privacySim.leakageReport && (
            <LeakageMeter
              report={privacySim.leakageReport}
              isGhostFleetActive={
                privacySim.ghostFleetStatus?.isActive || false
              }
              ghostFleetCharges={
                privacySim.ghostFleetStatus?.chargesRemaining || 0
              }
              isExpanded={expandedPanel === "leakage"}
              onToggle={() =>
                setExpandedPanel(expandedPanel === "leakage" ? null : "leakage")
              }
            />
          )}

          <AIStreamPanel
            history={aiReasoningHistory}
            isExpanded={expandedPanel === "ai"}
            onToggle={() =>
              setExpandedPanel(expandedPanel === "ai" ? null : "ai")
            }
          />
        </div>
      )}

      {isAIvsAIMode && (
        <AIBattleControls
          playbackSpeed={getPlaybackSpeed()}
          onSpeedChange={setPlaybackSpeed}
          gameState={gameState}
          isAIvsAIMode={isAIvsAIMode}
          currentReasoning={currentAIReasoning}
          onTakeHelm={handleTakeHelm}
        />
      )}

      {isPracticeMode && !isAIvsAIMode && !isVoyageActive && !isScenario && (
        <PracticeModeBanner
          onExit={exitPracticeMode}
          onShowDossier={privacySim.showDossier}
          showUpgradePrompt={!publicKey}
          onUpgrade={() => {
            exitPracticeMode();
            handleGameEvent(
              "Connect your wallet for ranked battles!",
            );
          }}
        />
      )}

      {!isPracticeMode && <ManualSyncButton />}

      {process.env.NODE_ENV !== "production" && !isPracticeMode && (
        <GameSyncStatus />
      )}

      <div className="min-h-screen bg-gradient-to-b from-slate-900 to-slate-800 text-white">
        <div className={!gameState || isVoyageActive || isScenario ? "" : "container mx-auto px-4 py-6"}>
          {/* The page header stays hidden while a scenario owns the table —
              including its completed result screen, and on the harbor title. */}
          {gameState && !isVoyageActive && !isScenario && (
            <GameHeader
              onSpectatorMode={openSpectatorMode}
              onOpenReferral={() => openSocialModal("referral")}
              onOpenLeaderboard={() => openSocialModal("leaderboard")}
              playerCount={gameState?.players?.length}
            />
          )}

          {gameState ? (
            <GameProvider wallet={wallet}>
              {isAIvsAIMode ? (
                <AIBattleErrorBoundary>
                  <GameContainer
                    onboardingActive={showOnboarding}
                    onShipAction={handleShipAction}
                    onShipClick={handleShipClick}
                    onCellSelect={handleCellSelect}
                    onNewGame={onVictoryNewGame}
                    onReturnToLobby={onVictoryReturnToLobby}
                    onOpenLeaderboard={() => openSocialModal("leaderboard")}
                    onOpenReferral={() => openSocialModal("referral")}
                    practiceTools={practiceTools}
                  />
                </AIBattleErrorBoundary>
              ) : (
                <GameContainer
                  onboardingActive={showOnboarding}
                  onShipAction={handleShipAction}
                  onShipClick={handleShipClick}
                  onCellSelect={handleCellSelect}
                  onNewGame={onVictoryNewGame}
                  onReturnToLobby={onVictoryReturnToLobby}
                  onOpenLeaderboard={() => openSocialModal("leaderboard")}
                  onOpenReferral={() => openSocialModal("referral")}
                  practiceTools={practiceTools}
                />
              )}
            </GameProvider>
          ) : (
            <EmptyStateView
              isConnected={!!publicKey}
              onPracticeMode={openPracticeMenu}
              onInstantPractice={handleInstantPractice}
              onCreateGame={handleCreateGame}
              onSpectatorMode={openSpectatorMode}
              onAIBattle={openAIBattleModal}
              onInstantWatch={handleInstantWatch}
              onStartBlackwater={handleStartBlackwater}
              onStartGambit={handleStartGambit}
              onOpenReferral={() => openSocialModal("referral")}
              onOpenLeaderboard={() => openSocialModal("leaderboard")}
            />
          )}
        </div>
      </div>
    </ErrorBoundary>
  );
}
