"use client";

/**
 * VoyageLedger — the whole compact header, contextual orders console and
 * logbook for rules-version-2 matches (plans/miniature-sea.md).
 *
 * One question at a time: the helm shows name, standing, weather and mute;
 * the floating orders console offers only the current decision; everything
 * else (receipts, stores, sound mix, exit, chart view, ship orders) lives in
 * the logbook dialog behind one button. No emoji; p8 tokens only.
 */

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { GameState, Player, Ship } from "@/types/game";
import { canIntercept, portGold } from "@/lib/engine/weather";
import { buildVisibilityProjection } from "@/lib/visibility";
import {
  BLACKWATER_TIDE,
  BLACKWATER_REEF,
  blackwaterScores,
  type BlackwaterRoute,
} from "@/lib/blackwater";
import { TERRITORY_RESOURCE_GENERATION } from "@/types/game";
import { usePirateGameStore } from "@/store/gameStore";
import { useSafeWallet } from "@/components/SafeWalletProvider";
import WeatherControl from "../WeatherControl";
import { Icon, type IconName } from "@/components/ui/Icon";
import CameraControl from "@/components/chart/CameraControl";
import {
  updateSoundSettings,
  useSoundSettings,
} from "@/lib/audio/settings";

const SALVAGE = TERRITORY_RESOURCE_GENERATION.treasure.gold ?? 10;

const WEATHER_LABEL: Record<string, { icon: IconName; label: string }> = {
  trade_winds: { icon: "trade-winds", label: "Trade winds" },
  storm: { icon: "storm", label: "Storm" },
  fog: { icon: "fog", label: "Fog" },
  calm: { icon: "calm", label: "Calm" },
};

function weatherMeta(state: GameState) {
  const w = state.globalWeather;
  if (!w || w.duration <= 0) return { icon: "compass" as IconName, label: "Clear" };
  return WEATHER_LABEL[w.type] ?? { icon: "compass" as IconName, label: w.type };
}

/** Effects/Sea sliders + mute toggle; shares the persisted settings keys. */
export function SoundControls() {
  const { muted, effects, sea } = useSoundSettings();
  return (
    <div className="voyage-sound">
      <label className="voyage-field">
        <input
          type="checkbox"
          checked={!muted}
          onChange={(e) => updateSoundSettings({ muted: !e.target.checked })}
        />
        Sound on
      </label>
      <label className="voyage-field">
        Effects
        <input
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={effects}
          aria-label="Effects volume"
          onChange={(e) =>
            updateSoundSettings({ effects: Number(e.target.value) })
          }
          className="accent-[var(--p8-brass)]"
        />
      </label>
      <label className="voyage-field">
        Sea
        <input
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={sea}
          aria-label="Sea ambience volume"
          onChange={(e) =>
            updateSoundSettings({ sea: Number(e.target.value) })
          }
          className="accent-[var(--p8-brass)]"
        />
      </label>
    </div>
  );
}

interface VoyageLedgerProps {
  gameState: GameState;
  currentPlayer: Player | null;
  isMyTurn: boolean;
  isPracticeMode: boolean;
  isSpectator?: boolean;
  scannedCoordinates: string[];
  selectedShipId: string | null;
  /** Compact practice controls (exit, dossier) rendered in the logbook. */
  practiceTools?: ReactNode;
  /** Route destination currently previewed on the chart, if any. */
  preview?: string | null;
  onPreview?: (coordinate: string | null) => void;
  /** Opens the full ship-orders menu drawer owned by the layout. */
  onOpenMenu?: () => void;
  /** Route offers shared with the chart — derived once in the layout. */
  routeOptions?: BlackwaterRoute[];
}

export default function VoyageLedger({
  gameState,
  currentPlayer,
  isMyTurn,
  isPracticeMode,
  isSpectator,
  scannedCoordinates,
  selectedShipId,
  practiceTools,
  preview,
  onPreview,
  onOpenMenu,
  routeOptions,
}: VoyageLedgerProps) {
  const makePracticeMove = usePirateGameStore((s) => s.makePracticeMove);
  const makePracticeAttack = usePirateGameStore((s) => s.makePracticeAttack);
  const makePracticeClaim = usePirateGameStore((s) => s.makePracticeClaim);
  const makePracticeIntercept = usePirateGameStore(
    (s) => s.makePracticeIntercept,
  );
  const passPracticeTurn = usePirateGameStore((s) => s.passPracticeTurn);
  const interceptRoute = usePirateGameStore((s) => s.interceptRoute);
  const wallet = useSafeWallet();
  const { muted } = useSoundSettings();
  const [interceptError, setInterceptError] = useState<string | null>(null);
  const [sendingOrder, setSendingOrder] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);

  const scenario = gameState.scenario;
  const isBlackwater = !!scenario && isPracticeMode;
  const rounds = scenario?.rounds ?? 0;

  // Practice guests have no wallet-derived player — fall back to the human
  // seat only there; on chain the wallet's own seat is authoritative.
  const human = useMemo(
    () =>
      currentPlayer ??
      (isPracticeMode
        ? (gameState.players.find((p) => !p.publicKey.startsWith("AI_")) ??
          null)
        : null),
    [currentPlayer, isPracticeMode, gameState.players],
  );

  const allShips = useMemo(
    () => gameState.players.flatMap((p) => p.ships).filter((s) => s.health > 0),
    [gameState.players],
  );

  const visibility = useMemo(
    () =>
      buildVisibilityProjection({
        gameMap: gameState.gameMap,
        ships: allShips,
        currentPlayerPK: human?.publicKey,
        scannedCoordinates,
        revealedCoordinates: human?.revealedCoordinates ?? [],
        spectatorMode: isSpectator ? "omniscient" : "public",
      }),
    [gameState.gameMap, allShips, human, scannedCoordinates, isSpectator],
  );

  const receipt = human ? gameState.lastIncome?.[human.publicKey] : undefined;
  const rate = portGold(gameState.globalWeather);
  // A confirmed storm's port-income drop — only when the receipt's old rate
  // is genuinely higher than the new one (the real change, not stale data).
  const storm =
    gameState.globalWeather?.type === "storm" &&
    (gameState.globalWeather?.duration ?? 0) > 0;
  const previousRate =
    storm && receipt && receipt.portRate > rate ? receipt.portRate : null;
  const weather = weatherMeta(gameState);

  // ---- public intercept orders (unchanged v2 rules)
  const selectedShip: Ship | null = selectedShipId
    ? (allShips.find((s) => s.id === selectedShipId) ?? null)
    : null;
  const interceptTargets = useMemo(() => {
    if (!human || !isMyTurn || isSpectator || !selectedShip) return [];
    return gameState.gameMap.cells
      .flat()
      .filter(
        (cell) =>
          visibility.getCoordinateIntel(cell.coordinate) === "current" &&
          (cell.type === "port" || cell.type === "treasure") &&
          canIntercept(gameState, human, selectedShip.id, cell.coordinate),
      );
  }, [gameState, human, isMyTurn, isSpectator, selectedShip, visibility]);

  const orderIntercept = (coordinate: string) => {
    if (!selectedShip || sendingOrder) return;
    setInterceptError(null);
    if (isPracticeMode) {
      if (!makePracticeIntercept(selectedShip.id, coordinate)) {
        setInterceptError("That order was refused.");
      }
      return;
    }
    if (!wallet) {
      setInterceptError("Connect a wallet to send the order on chain.");
      return;
    }
    setSendingOrder(true);
    void interceptRoute(
      Number(gameState.gameId),
      selectedShip.id,
      coordinate,
      wallet,
    )
      .then((ok) => {
        setSendingOrder(false);
        if (!ok) setInterceptError("Order transaction failed.");
      })
      .catch((err) => {
        setSendingOrder(false);
        setInterceptError(
          err instanceof Error ? err.message : "Order transaction failed.",
        );
      });
  };

  // ---- scenario state
  const tide =
    gameState.players.find((p) => p.publicKey === BLACKWATER_TIDE) ?? null;
  const reef =
    gameState.players.find((p) => p.publicKey === BLACKWATER_REEF) ?? null;
  const tideSloop = tide?.ships.find((s) => s.type === "sloop" && s.health > 0);
  const tideFrigate = tide?.ships.find(
    (s) => s.type === "frigate" && s.health > 0,
  );
  const reefSloop = reef?.ships.find((s) => s.type === "sloop" && s.health > 0);
  const onRoute = tideSloop
    ? gameState.gameMap.cells[tideSloop.position.x]?.[tideSloop.position.y]
    : undefined;
  const myOrder = human ? gameState.intercepts?.[human.publicKey] : undefined;
  const sloopOnRoute =
    onRoute && (onRoute.type === "port" || onRoute.type === "treasure");

  const scores = scenario ? blackwaterScores(gameState) : null;
  const canAct =
    isBlackwater &&
    isMyTurn &&
    !isSpectator &&
    tide?.publicKey === human?.publicKey;

  // The chart marks the same offers — unsurveyed routes stay off the
  // console just as they stay off the map.
  const routes = useMemo(
    () =>
      (routeOptions ?? []).filter(
        (r) => visibility.getCoordinateIntel(r.coordinate) === "current",
      ),
    [routeOptions, visibility],
  );

  // Escape cancels a route preview from anywhere on the table — but never
  // reaches past a summoned dialog.
  useEffect(() => {
    if (!preview) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !document.querySelector("dialog[open]")) {
        onPreview?.(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [preview, onPreview]);

  const openLogbook = () => dialogRef.current?.showModal();
  const closeLogbook = () => dialogRef.current?.close();

  const sail = (coordinate: string) => {
    if (!tideSloop) return;
    const [x, y] = coordinate.split(",").map(Number);
    onPreview?.(null);
    makePracticeMove(tideSloop.id, x ?? 0, y ?? 0);
  };

  // ---- helm strings
  const helmTitle = scenario ? "Blackwater" : "Voyage";
  const helmSub = scenario
    ? "Scripted practice"
    : isPracticeMode
      ? "Practice voyage"
      : "On-chain voyage";
  const turnOwner = isSpectator
    ? gameState.players[gameState.currentPlayerIndex]?.username ?? "—"
    : isMyTurn
      ? "Your move"
      : "Rival's move";

  // ---- orders console content: one question at a time
  // A selected frigate's intercept orders replace the scenario shortcuts.
  const showScenarioOrders = canAct && interceptTargets.length === 0;
  const previewRoute = preview
    ? routes.find((r) => r.coordinate === preview)
    : undefined;
  let prompt: ReactNode;
  if (previewRoute) {
    prompt = `${previewRoute.gold}g · ${previewRoute.blocked}g if blocked`;
  } else if (!isMyTurn || isSpectator) {
    prompt = scenario ? "Resolving…" : `${turnOwner}`;
  } else if (showScenarioOrders && reefSloop && tideFrigate) {
    prompt = "Finish with the most gold.";
  } else if (showScenarioOrders && !sloopOnRoute && routes.length > 0) {
    // Storm at the R2 route choice: name the real drop from the confirmed
    // receipt instead of the plain question — same live region, no new row.
    prompt =
      previousRate !== null ? (
        <span className="voyage-storm-drop">
          <Icon name="storm" size={13} />
          <span aria-hidden="true">
            Storm: {previousRate}g → <strong>{rate}g</strong> per port
          </span>
          <span className="sr-only">
            Storm. Port income falls from {previousRate} to {rate} gold per
            round.
          </span>
        </span>
      ) : (
        "Where shall we sail?"
      );
  } else if (showScenarioOrders && sloopOnRoute && onRoute?.owner !== tide?.publicKey) {
    prompt = "Claim the route.";
  } else if (scenario) {
    prompt =
      receipt && receipt.denied > 0
        ? `Reef intercepted ${receipt.denied}g.`
        : receipt && receipt.salvage > 0
          ? `Salvaged ${receipt.salvage}g.`
          : receipt
            ? `The port paid +${receipt.gold}g.`
            : "Settle the round.";
  } else {
    prompt = selectedShip ? "Give the order." : "Select a ship.";
  }

  const showPreview = (r: { coordinate: string }) =>
    preview === r.coordinate;

  return (
    <>
      {/* ===== HELM — the compact header ===== */}
      <header className="voyage-helm">
        <div className="voyage-helm-left">
          <Icon name="compass" size={15} className="voyage-mark" />
          <div className="voyage-titleblock">
            <span className="voyage-title">{helmTitle}</span>
            <span className="voyage-sub">{helmSub}</span>
          </div>
        </div>

        <div className="voyage-helm-center">
          {scores ? (
            <>
              <span className="voyage-score">
                <span className="voyage-pennant voyage-pennant-tide" />
                Tide {scores.tide}
                <span className="voyage-score-sep">·</span>
                Reef {scores.reef}
                <span className="voyage-pennant voyage-pennant-reef" />
              </span>
              <span className="voyage-round">
                R{Math.min(gameState.turnNumber, rounds)}/{rounds}
              </span>
            </>
          ) : (
            <>
              <span className="voyage-score">{turnOwner}</span>
              <span className="voyage-round">
                R{gameState.turnNumber} · {human ? `${human.resources.gold}g` : ""}
              </span>
            </>
          )}
        </div>

        <div className="voyage-helm-right">
          <span className="voyage-forecast" data-storm={storm || undefined}>
            <span className="voyage-weather">
              <Icon name={weather.icon} size={13} />
              {weather.label}
              {gameState.globalWeather?.duration ? (
                <span className="voyage-wxdur">
                  {" "}
                  · {gameState.globalWeather.duration}r
                </span>
              ) : null}
            </span>
            <span className="voyage-rate">
              {receipt && receipt.portRate !== rate
                ? `${receipt.portRate} → ${rate}g`
                : `${rate}g`}
              /port
            </span>
          </span>
          <button
            type="button"
            className="voyage-btn"
            aria-label={muted ? "Unmute sound" : "Mute sound"}
            title={muted ? "Unmute sound" : "Mute sound"}
            onClick={() => updateSoundSettings({ muted: !muted })}
          >
            <Icon name={muted ? "volume-off" : "volume"} size={15} />
          </button>
          <button
            type="button"
            className="voyage-btn"
            aria-label="Open logbook"
            title="Logbook"
            onClick={openLogbook}
          >
            <Icon name="log" size={15} />
          </button>
        </div>
      </header>

      {/* ===== ORDERS — the floating console under the chart =====
          Scenario play always shows it; an ordinary voyage summons it only
          when a selected frigate has intercept orders or a notice is up.
          Ordinary pass/end-turn stays on the existing action rail. */}
      {(scenario ||
        interceptTargets.length > 0 ||
        myOrder ||
        interceptError) && (
      <div className="voyage-orders" role="group" aria-label="Ship orders">
        <p className="voyage-prompt" aria-live="polite">
          {prompt}
        </p>
        <div className="voyage-choices">
          {/* R1: sink the picket sloop */}
          {showScenarioOrders && reefSloop && tideFrigate && (
            <button
              type="button"
              className="voyage-order voyage-order-strong"
              onClick={() => makePracticeAttack(tideFrigate.id, reefSloop.id)}
            >
              Fire broadside
            </button>
          )}

          {/* R2: preview, then explicitly sail. While a destination is
              previewed only that route stays — the question above carries
              the normal and blocked return. */}
          {showScenarioOrders &&
            !sloopOnRoute &&
            routes.map((r) =>
              showPreview(r) ? (
                <span key={r.coordinate} className="voyage-preview-pair">
                  <button
                    type="button"
                    className="voyage-order voyage-order-strong"
                    aria-label={`Sail to ${r.name.toLowerCase()}`}
                    onClick={() => sail(r.coordinate)}
                  >
                    Sail to {r.name.toLowerCase()}
                  </button>
                  <button
                    type="button"
                    className="voyage-order"
                    onClick={() => onPreview?.(null)}
                  >
                    Cancel route
                  </button>
                </span>
              ) : previewRoute ? null : (
                <button
                  key={r.coordinate}
                  type="button"
                  className="voyage-order"
                  aria-label={`Preview ${r.name.toLowerCase()}`}
                  onClick={() => onPreview?.(r.coordinate)}
                >
                  {r.name} +{r.gold}g
                </button>
              ),
            )}

          {/* R3: claim the cell the sloop stands on (hold never shows
              alongside it — the claim is the pending decision). */}
          {showScenarioOrders && sloopOnRoute && onRoute?.owner !== tide?.publicKey && (
            <button
              type="button"
              className="voyage-order voyage-order-strong"
              onClick={() => makePracticeClaim(tideSloop!.id)}
            >
              Claim the {onRoute?.type === "treasure" ? "wreck" : "port"}
            </button>
          )}

          {/* R4 (or any wrapped-up turn): settle and pass */}
          {showScenarioOrders &&
            !(sloopOnRoute && onRoute?.owner !== tide?.publicKey) &&
            (sloopOnRoute || (!reefSloop && routes.length === 0)) && (
              <button
                type="button"
                className="voyage-order voyage-order-strong"
                onClick={() => passPracticeTurn()}
              >
                Hold for income
              </button>
            )}

          {/* Public intercept orders for a selected frigate (v2 rules) */}
          {interceptTargets.map((cell) => {
            const open = cell.type === "treasure" ? SALVAGE : rate;
            return (
              <button
                key={cell.coordinate}
                type="button"
                className="voyage-order"
                disabled={sendingOrder}
                onClick={() => orderIntercept(cell.coordinate)}
                title={`Public order: deny ${cell.coordinate}'s gold this round`}
              >
                Intercept {cell.coordinate}{" "}
                {cell.type === "treasure" ? "wreck" : "port"} — {open}g at
                stake
              </button>
            );
          })}
        </div>
        {(myOrder || interceptError) && (
          <p className="voyage-order-note" role={interceptError ? "alert" : undefined}>
            {interceptError ?? `Intercept ordered: ${myOrder}`}
          </p>
        )}
      </div>
      )}

      {/* ===== LOGBOOK — summoned, never covering the chart ===== */}
      <dialog
        ref={dialogRef}
        className="voyage-logbook"
        aria-label="Captain's logbook"
      >
        <div className="voyage-logbook-head">
          <h2 className="voyage-title">Logbook</h2>
          <form method="dialog">
            <button
              type="submit"
              className="voyage-btn"
              aria-label="Close logbook"
            >
              <Icon name="close" size={15} />
            </button>
          </form>
        </div>

        <p className="voyage-sub">
          {scenario
            ? `Most gold after ${rounds} rounds · scripted practice${scenario.day !== "blackwater" ? ` · ${scenario.day}` : ""}`
            : "Route economy · ports pay at the round wrap"}
        </p>

        {receipt && (
          <section aria-label="Last receipt" className="voyage-logbook-sec">
            <h3>R{receipt.round} receipt</h3>
            <p>
              +{receipt.gold + receipt.salvage}g
              {receipt.salvage > 0 && ` (incl. ${receipt.salvage} salvage)`}
              {receipt.denied > 0 && ` · −${receipt.denied} intercepted`}
              {(receipt.crew > 0 || receipt.supplies > 0) &&
                ` · +${receipt.crew} crew +${receipt.supplies} supplies`}
            </p>
          </section>
        )}

        {human && (
          <section aria-label="Stores" className="voyage-logbook-sec">
            <h3>Stores</h3>
            <p>
              {human.resources.gold}g · {human.resources.crew} crew ·{" "}
              {human.resources.cannons} cannons · {human.resources.supplies}{" "}
              supplies
            </p>
          </section>
        )}

        <section aria-label="Chart" className="voyage-logbook-sec">
          <button
            type="button"
            className="voyage-order"
            onClick={() =>
              window.dispatchEvent(new CustomEvent("pir8:toggle-chart"))
            }
          >
            Toggle chart view <kbd>T</kbd>
          </button>
          <CameraControl scenario={isBlackwater} />
        </section>

        <section aria-label="Interception" className="voyage-logbook-sec">
          <h3>Interception</h3>
          <p>
            {scenario
              ? "Simulated interception. Orders are public."
              : "Interception orders are public."}
          </p>
        </section>

        <section aria-label="Sound" className="voyage-logbook-sec">
          <details>
            <summary aria-label="Sound settings">Sound settings</summary>
            <SoundControls />
          </details>
        </section>

        {!isPracticeMode && !isSpectator && (
          <section aria-label="On-chain weather" className="voyage-logbook-sec">
            <h3>MagicBlock VRF</h3>
            <WeatherControl key={gameState.gameId} gameId={gameState.gameId} />
          </section>
        )}

        {scenario && (
          <section aria-label="Proof" className="voyage-logbook-sec">
            <a
              className="voyage-order"
              href="/proof"
              target="_blank"
              rel="noopener noreferrer"
            >
              Devnet evidence (separate from practice)
            </a>
          </section>
        )}

        {scenario && isMyTurn && !isSpectator && (
          <section aria-label="Pass turn" className="voyage-logbook-sec">
            <button
              type="button"
              className="voyage-order"
              onClick={() => {
                closeLogbook();
                passPracticeTurn();
              }}
            >
              Pass turn
            </button>
          </section>
        )}

        {onOpenMenu && (
          <section aria-label="Ship orders" className="voyage-logbook-sec">
            <button
              type="button"
              className="voyage-order"
              onClick={() => {
                closeLogbook();
                onOpenMenu();
              }}
            >
              Ship orders
            </button>
          </section>
        )}

        {practiceTools && (
          <section aria-label="Practice" className="voyage-logbook-sec">
            {practiceTools}
          </section>
        )}
      </dialog>
    </>
  );
}
