"use client";

import { useState, useRef, useEffect, useMemo, useCallback } from "react";
import type { CSSProperties } from "react";
import { GameMap, Ship, ShipType, TerritoryCellType, GameEvent, WeatherEffect } from "../types/game";
import { PirateGameManager } from "../lib/pirateGameEngine";
import { MapEngine } from "@/lib/engine/map";
import { GameBalance } from "../lib/gameBalance";
import TerritoryTooltip from "./TerritoryTooltip";
import { useMobileOptimized } from "@/hooks/useMobileOptimized";
import { buildVisibilityProjection } from "@/lib/visibility";
import { buildCellAriaLabel } from "@/lib/cellAccessibility";
import dynamic from "next/dynamic";
import type { BlackwaterRoute } from "@/lib/blackwater";
import type { RoundIncome } from "@/types/game";

/**
 * Route destination marker — the blackwater shape widened to any label so
 * scenario order targets (Captain's Gambit capture/salvage/intercept/sail)
 * can ride the same flag/preview channel. Blackwater's own "Port"/"Wreck"
 * labels remain valid values.
 */
export type RouteMarker = Omit<BlackwaterRoute, "name"> & { name: string };
import type { ChartCell, ChartShip } from "./chart/ChartStage";
import { useCameraMode } from "@/lib/voyageCamera";
import { useResponsiveSafe } from "@/contexts/ResponsiveContext";

// three.js (~1MB) must not ride along with first paint: the chart canvas only
// mounts after boot when chart mode is on, so split it into its own chunk.
const ChartStage = dynamic(() => import("./chart/ChartStage"), {
  ssr: false,
});
import { Icon } from "./ui/Icon";

interface PlayerInfo {
  publicKey: string;
  username?: string;
}

interface PirateMapProps {
  gameMap: GameMap;
  ships: Ship[];
  players?: PlayerInfo[];
  onCellSelect: (coordinate: string) => void;
  onShipClick?: (ship: Ship) => void;
  isMyTurn: boolean;
  selectedShipId?: string;
  currentPlayerPK?: string;
  scannedCoordinates?: string[];
  revealedCoordinates?: string[];
  spectatorMode?: "public" | "omniscient";
  /** 0..1 — how much of the turn remains. Drives the lantern. Defaults to full. */
  turnProgress?: number;
  turnNumber?: number;
  /** Active weather — drives the chart's storm/fog look. */
  weather?: WeatherEffect | null;
  /** Latest event; a visible ship_attacked animates on the chart table. */
  lastEvent?: GameEvent | null;
  /** Drill/demo board: scenery only, no hover intel or selection panels. */
  drill?: boolean;
  /** Drill annotations: coordinate → short label rendered on the square. */
  drillTargets?: Record<string, string>;
  /**
   * Fill the table: inside a `containerType: size` flex cell, size the board
   * from container units instead of content, and hide the detail blocks the
   * action rail already covers. Replay/spectator uses keep the default.
   */
  fitTable?: boolean;
  /** Current per-port gold rate for tooltips (defaults to the base 5). */
  portRate?: number;
  /**
   * Living-miniature-sea mode (rules v2): full-bleed water sizing, the chart
   * toggle stowed in the logbook, and route destinations marked on cells.
   */
  voyage?: boolean;
  /** Offered route destinations (shared scenario route derivation). */
  routeOptions?: RouteMarker[];
  /** Destination currently being previewed (dotted route + gold outline). */
  routePreview?: string | null;
  /** Latest confirmed round receipt — powers the settlement flourishes. */
  receipt?: RoundIncome;
  /** Tapping a route cell previews it — never commits the sail. */
  onPreview?: (coordinate: string | null) => void;
  /** The canonical Battle of Blackwater — unlocks the broadside closeup. */
  blackwater?: boolean;
}

const shipLabels: Record<ShipType, string> = {
  sloop: "S",
  frigate: "F",
  galleon: "G",
  flagship: "X",
};

const territoryLabels: Record<TerritoryCellType, string> = {
  water: "",
  island: "IS",
  port: "PT",
  treasure: "$",
  storm: "ST",
  reef: "RF",
  whirlpool: "WP",
};

/** Cell type ids shared with chartShaders.ts. Keep these in the same order. */
const TERRAIN_INDEX: Record<TerritoryCellType, number> = {
  water: 0,
  island: 1,
  port: 2,
  treasure: 3,
  storm: 4,
  reef: 5,
  whirlpool: 6,
};

const CHART_MODE_STORAGE_KEY = "p8-chart-mode";

function ShipToken({
  type,
  color,
  isSelected,
  animationClass,
}: {
  type: ShipType;
  color: string;
  isSelected: boolean;
  animationClass?: { type: "move" | "attack" | "damaged"; timestamp: number };
}) {
  return (
    <span
      className={`ship-token ship-token-${type} ${
        animationClass ? `ship-anim-${animationClass.type}` : ""
      } ${isSelected ? "ship-token-selected" : ""}`}
      style={{ "--ship-color": color } as CSSProperties}
      aria-label={`${type} ship`}
    >
      <span className="ship-token-hull" />
      <span className="ship-token-mast" />
      <span className="ship-token-label">{shipLabels[type]}</span>
    </span>
  );
}

function TerritoryToken({
  type,
  isScanned,
}: {
  type: TerritoryCellType;
  isScanned: boolean;
}) {
  return (
    <div
      className={`territory-token territory-token-${type} ${
        isScanned ? "territory-token-scanned" : "territory-token-unscanned"
      }`}
      aria-label={`${type} territory`}
    >
      <span className="territory-token-mark">{territoryLabels[type]}</span>
    </div>
  );
}

export default function PirateMap({
  gameMap,
  ships,
  players = [],
  onCellSelect,
  onShipClick,
  isMyTurn,
  selectedShipId,
  currentPlayerPK,
  scannedCoordinates = [],
  revealedCoordinates = [],
  spectatorMode = "public",
  turnProgress = 1,
  turnNumber = 0,
  weather = null,
  lastEvent = null,
  drill = false,
  drillTargets,
  fitTable = false,
  portRate = 5,
  voyage = false,
  routeOptions,
  routePreview = null,
  onPreview,
  blackwater = false,
  receipt,
}: PirateMapProps) {
  const [hoveredCoordinate, setHoveredCoordinate] = useState<string | null>(null);
  const [tooltipPosition, setTooltipPosition] = useState({ x: 0, y: 0 });
  const [focusedCoordinate, setFocusedCoordinate] = useState<string>("0,0");
  const mapRef = useRef<HTMLDivElement>(null);

  // ENHANCED mobile optimization
  const {
    isMobile,
    getGridSize,
    shouldReduceAnimations,
    classes,
    touchHandlers,
    triggerHaptic,
  } = useMobileOptimized({
    onTap: (element) => {
      const coordinate = element.dataset['coordinate'];
      if (coordinate) handleCellClick(coordinate);
    },
    onLongPress: (element) => {
      const coordinate = element.dataset['coordinate'];
      if (coordinate && isMobile) {
        setHoveredCoordinate(coordinate);
        triggerHaptic('medium');
      }
    },
  });

  // ---------------------------------------------------------------------------
  // Chart view (DESIGN.md §1). Diegetic by default on capable devices, flat on
  // demand with `T`. The flat view is the fairness mode, not a fallback.
  // ---------------------------------------------------------------------------
  const [chartMode, setChartMode] = useState(false);
  // Camera mode (cinematic/balanced/tactical) from the shared store — the
  // select lives in the harbor menu and the voyage logbook. Reduced motion
  // forces tactical no matter the preference.
  const { prefersReducedMotion: reducedMotion } = useResponsiveSafe();
  const cameraMode = useCameraMode(blackwater);
  // DOM tokens stay visible until GL actually reports ready — on machines
  // without WebGL the flat chart is the view, not an invisible board.
  const [chartGlReady, setChartGlReady] = useState(false);
  // Once opened, keep the GL context alive but stopped. Toggling back is then a
  // fade, not a shader-compile hitch; before the first opening mobile/flat users
  // never pay for WebGL at all.
  const [chartBooted, setChartBooted] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    let stored: string | null = null;
    try {
      stored = window.localStorage.getItem(CHART_MODE_STORAGE_KEY);
    } catch {
      stored = null; // private mode — fall through to the default
    }
    if (stored !== null) {
      setChartMode(stored === "1");
      return;
    }
    // Default on where we can afford it. Reduced-motion users get the flat view.
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    setChartMode((voyage || !isMobile) && !reduced);
  }, [isMobile, voyage]);

  useEffect(() => {
    if (chartMode) setChartBooted(true);
  }, [chartMode]);

  // Strategic pitch: the board box flattens (wider than tall) and the ortho
  // camera tilts to match — the projection stays affine, so DOM cells and
  // sea-level points still line up exactly. Tactical/reduced keeps the square.
  const angled =
    voyage && chartMode && chartGlReady && cameraMode !== "tactical" && !reducedMotion;
  const depth = angled ? (isMobile ? 0.92 : 0.82) : 1;
  // The broadside closeup only exists in Blackwater on the chart view.
  const engagement =
    blackwater && chartMode && !reducedMotion && cameraMode !== "tactical"
      ? cameraMode
      : null;
  const [engagementActive, setEngagementActive] = useState(false);
  const [skipToken, setSkipToken] = useState(0);
  const [srStatus, setSrStatus] = useState("");
  const skipRef = useRef<HTMLButtonElement>(null);
  const preShotFocus = useRef<Element | null>(null);
  // Toggling flat/tactical mid-shot must not leave a stale scene behind.
  useEffect(() => {
    if (!engagement) setSkipToken((t) => t + 1);
  }, [engagement]);
  // Shot open/close a11y: announce the kill, offer keyboard users Skip,
  // restore focus to whatever was live before (or the board) on dismissal.
  useEffect(() => {
    if (engagementActive) {
      preShotFocus.current = document.activeElement;
      setSrStatus("Broadside hit. Enemy ship sunk.");
      const ae = document.activeElement as HTMLElement | null;
      // Don't steal focus from an open dialog; help only page-level users.
      if (
        !document.querySelector("dialog[open]") &&
        (!ae || ae === document.body || !!mapRef.current?.contains(ae))
      ) {
        skipRef.current?.focus({ preventScroll: true });
      }
    } else {
      const ae = document.activeElement as HTMLElement | null;
      // If focus was stranded inside the now-inert grid, hand it back.
      if (
        ae &&
        preShotFocus.current &&
        !document.querySelector("dialog[open]")
      ) {
        const stranded =
          ae === document.body ||
          ae.closest("[inert]") ||
          ae === skipRef.current;
        if (stranded) {
          const prev = preShotFocus.current as HTMLElement | null;
          const fallback =
            mapRef.current
              ?.closest(".voyage-table")
              ?.querySelector<HTMLElement>(
                ".voyage-orders button:not(:disabled)",
              ) ??
            mapRef.current?.querySelector<HTMLElement>('[tabindex="0"]') ??
            mapRef.current;
          (prev && prev !== document.body && document.contains(prev)
            ? prev
            : fallback
          )?.focus?.({ preventScroll: true });
        }
      }
      preShotFocus.current = null;
    }
  }, [engagementActive]);

  const toggleChartMode = useCallback(() => {
    setChartMode((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(CHART_MODE_STORAGE_KEY, next ? "1" : "0");
      } catch {
        /* private mode — the preference just won't persist */
      }
      return next;
    });
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      if (target?.isContentEditable) return;
      // Hotkeys stay out of a summoned native dialog (the logbook).
      if (document.querySelector("dialog[open]")) return;
      if (e.key === "t" || e.key === "T") {
        e.preventDefault();
        toggleChartMode();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [toggleChartMode]);

  // The under-board toggle is stowed in the voyage logbook; the same action
  // arrives as a custom event there (T key keeps working everywhere).
  useEffect(() => {
    const onToggle = () => toggleChartMode();
    window.addEventListener("pir8:toggle-chart", onToggle);
    return () => window.removeEventListener("pir8:toggle-chart", onToggle);
  }, [toggleChartMode]);

  // CONSOLIDATED animation state
  const [shipAnimations, setShipAnimations] = useState<Map<string, { type: "move" | "attack" | "damaged"; timestamp: number }>>(new Map());
  const [damageNumbers, setDamageNumbers] = useState<Array<{ id: string; shipId: string; amount: number; position: string; timestamp: number }>>([]);
  const prevShipsRef = useRef<Map<string, { position: string; health: number }>>(new Map());

  // ENHANCED animation detection
  useEffect(() => {
    if (shouldReduceAnimations()) return;

    const now = Date.now();
    const prevShips = prevShipsRef.current;

    ships.forEach((ship) => {
      const currentPos = PirateGameManager.coordinateToString(ship.position);
      const prev = prevShips.get(ship.id);

      if (prev && prev.position !== currentPos) {
        setShipAnimations(prev => new Map(prev.set(ship.id, { type: "move", timestamp: now })));
      }

      if (prev && prev.health > ship.health) {
        const damage = prev.health - ship.health;
        setDamageNumbers(prev => [...prev, { id: `${ship.id}-${now}`, shipId: ship.id, amount: damage, position: currentPos, timestamp: now }]);
        setShipAnimations(prev => new Map(prev.set(ship.id, { type: "damaged", timestamp: now })));
      }
    });

    prevShipsRef.current = new Map(ships.map(s => [s.id, { position: PirateGameManager.coordinateToString(s.position), health: s.health }]));
  }, [ships, shouldReduceAnimations]);

  // Damage numbers expire once, at their own deadline — no polling interval.
  useEffect(() => {
    if (damageNumbers.length === 0) return;
    const oldest = damageNumbers[0]?.timestamp ?? Date.now();
    const remaining = Math.max(0, 1500 - (Date.now() - oldest)) + 20;
    const timer = setTimeout(() => {
      const now = Date.now();
      setDamageNumbers((prev) => prev.filter((dmg) => now - dmg.timestamp < 1500));
    }, remaining);
    return () => clearTimeout(timer);
  }, [damageNumbers]);

  const visibility = useMemo(
    () =>
      buildVisibilityProjection({
        gameMap,
        // Sunk hulls grant no vision and hold no coordinate.
        ships: ships.filter((ship) => ship.health > 0),
        currentPlayerPK,
        scannedCoordinates,
        revealedCoordinates,
        spectatorMode,
      }),
    [gameMap, ships, currentPlayerPK, scannedCoordinates, revealedCoordinates, spectatorMode],
  );
  const visibleShips = visibility.visibleShips;

  // Offered route destinations, only on surveyed water — hidden intel stays
  // hidden even from the price flags.
  const routeByCoord = useMemo(() => {
    const map = new Map<string, RouteMarker>();
    for (const r of routeOptions ?? []) {
      if (visibility.getCoordinateIntel(r.coordinate) === "current") {
        map.set(r.coordinate, r);
      }
    }
    return map;
  }, [routeOptions, visibility]);

  const handleCellClick = (coordinate: string) => {
    if (!isMyTurn) return;
    // A route destination tap previews the sail; only the orders console
    // commits it, so a touch can never silently move the ship.
    if (routeByCoord.has(coordinate)) {
      onPreview?.(coordinate);
      return;
    }
    const ship = getShipAtPosition(coordinate);
    if (ship && isMyShip(ship) && onShipClick) {
      onShipClick(ship);
      return;
    }
    // Tapping an enemy is an attack order, never a move: routing it to
    // onCellSelect stacked the attacker onto the enemy's cell (or, on a
    // stale chart, evaporated). Round-2 playtest: clicks in ambush range
    // dealt no damage and gave no feedback.
    if (ship && isEnemyShip(ship) && onShipClick) {
      onShipClick(ship);
      return;
    }
    onCellSelect(coordinate);
  };

  const handleCellHover = (coordinate: string, event: React.MouseEvent) => {
    if (isMobile || drill) return;
    // The tooltip must never sit on top of a marked route cell.
    if (routeByCoord.has(coordinate)) {
      setHoveredCoordinate(null);
      return;
    }
    setHoveredCoordinate(coordinate);
    setTooltipPosition({ x: event.clientX, y: event.clientY });
  };

  const gridSize = getGridSize();

  const shipByCoordinate = useMemo(() => {
    const index = new Map<string, Ship>();
    for (const ship of visibleShips) {
      if (ship.health <= 0) continue;
      index.set(PirateGameManager.coordinateToString(ship.position), ship);
    }
    return index;
  }, [visibleShips]);

  const getShipAtPosition = (coordinate: string): Ship | undefined => {
    return shipByCoordinate.get(coordinate);
  };

  const isMyShip = (ship: Ship): boolean => {
    return ship.id.startsWith(currentPlayerPK || '');
  };

  const getPlayerColor = (shipId: string): string => {
    const playerIndex = players.findIndex(p => shipId.startsWith(p.publicKey));
    const colors = ['#00D9FF', '#FFD700', '#FF00FF', '#BC13FE'];
    return colors[playerIndex % colors.length] || "#ffffff";
  };

  const selectedShip = selectedShipId
    ? visibleShips.find((ship) => ship.id === selectedShipId)
    : undefined;

  const isEnemyShip = (ship: Ship): boolean => {
    if (!currentPlayerPK) return false;
    return !ship.id.startsWith(currentPlayerPK);
  };

  const getDistanceFromSelected = (coordinate: string): number | null => {
    if (!selectedShip) return null;
    return PirateGameManager.calculateDistance(
      selectedShip.position,
      PirateGameManager.stringToCoordinate(coordinate),
    );
  };

  const threatenedCoordinates = useMemo(() => {
    const threatened = new Set<string>();
    if (!currentPlayerPK) return threatened;
    for (const ship of visibleShips) {
      if (ship.health <= 0) continue;
      if (ship.id.startsWith(currentPlayerPK)) continue;
      const range = GameBalance.SHIP_BALANCE[ship.type].range;
      for (let x = 0; x < gridSize; x++) {
        for (let y = 0; y < gridSize; y++) {
          if (PirateGameManager.calculateDistance(ship.position, { x, y }) <= range) {
            threatened.add(`${x},${y}`);
          }
        }
      }
    }
    return threatened;
  }, [visibleShips, currentPlayerPK, gridSize]);

  const isCoordinateThreatened = (coordinate: string): boolean => {
    return threatenedCoordinates.has(coordinate);
  };

  const getTacticalState = (coordinate: string) => {
    const targetShip = getShipAtPosition(coordinate);
    const isThreatened = isCoordinateThreatened(coordinate);

    if (!selectedShip) {
      return {
        isMoveOption: false,
        isAttackOption: false,
        isThreatened,
        targetShip,
      };
    }

    const distance = getDistanceFromSelected(coordinate) ?? Infinity;
    const selectedRange = GameBalance.SHIP_BALANCE[selectedShip.type].range;
    const isSelectedPosition =
      PirateGameManager.coordinateToString(selectedShip.position) === coordinate;

    // Highlights are a promise: a lit cell must execute. Move uses the same
    // traversability check as the engine (islands, reefs, whirlpools are
    // never lit), and attack uses the engine's 1.5x range rule — the same
    // rule the orders-panel auto-attack uses. Round-2 playtest: lit cells
    // evaporated on click because the highlight and the engine disagreed.
    const isMoveOption =
      !isSelectedPosition &&
      !targetShip &&
      distance <= selectedShip.speed &&
      MapEngine.isPathClear(
        gameMap,
        selectedShip.position,
        PirateGameManager.stringToCoordinate(coordinate),
      );

    const isAttackOption =
      !!targetShip &&
      isEnemyShip(targetShip) &&
      distance <= selectedRange * 1.5;

    return { isMoveOption, isAttackOption, isThreatened, targetShip };
  };

  const getDamagePreview = (targetShip?: Ship): string | null => {
    if (!selectedShip || !targetShip) return null;
    const distance = PirateGameManager.calculateDistance(
      selectedShip.position,
      targetShip.position,
    );
    const range = GameBalance.calculateCombatDamageRange({
      attackerType: selectedShip.type,
      defenderType: targetShip.type,
      attackerHealth: selectedShip.health,
      defenderDefense: targetShip.defense,
      turnNumber,
      distance,
    });
    return range.min === range.max ? `${range.min}` : `${range.min}-${range.max}`;
  };

  const getCellContent = (coordinate: string) => {
    const ship = getShipAtPosition(coordinate);
    const cell = visibility.getVisibleCell(coordinate);
    const intelState = visibility.getCoordinateIntel(coordinate);
    const isScanned = intelState === "current";

    if (ship) {
      const isSelected = selectedShipId === ship.id;
      const playerColor = getPlayerColor(ship.id);
      const animationClass = shipAnimations.get(ship.id);

      return (
        <div className="relative w-full h-full flex items-center justify-center">
          <ShipToken
            type={ship.type}
            color={playerColor}
            isSelected={isSelected}
            animationClass={animationClass && !shouldReduceAnimations() ? animationClass : undefined}
          />

          <div
            className="health-bar"
            data-full-health={ship.health >= ship.maxHealth || undefined}
          >
            <div
              className="h-full transition-all duration-300"
              style={{
                width: `${(ship.health / ship.maxHealth) * 100}%`,
                backgroundColor: ship.health > ship.maxHealth * 0.5 ? "#22c55e" : ship.health > ship.maxHealth * 0.25 ? "#eab308" : "#ef4444"
              }}
            />
          </div>

          {damageNumbers.filter(dmg => dmg.shipId === ship.id).map(dmg => (
            <div key={dmg.id} className="damage-number">-{dmg.amount}</div>
          ))}
        </div>
      );
    }

    if (cell) {
      return <TerritoryToken type={cell.type} isScanned={isScanned} />;
    }

    return null;
  };

  const totalCells = gridSize * gridSize;

  // Indexed once per map change instead of `flatCells.find` inside the cell loop.
  const cellIndex = useMemo(() => {
    const map = new Map<string, (typeof gameMap.cells)[number][number]>();
    for (const row of gameMap.cells) for (const cell of row) map.set(cell.coordinate, cell);
    return map;
  }, [gameMap]);

  const getCellAt = (coordinate: string) => cellIndex.get(coordinate);

  // ---------------------------------------------------------------------------
  // Chart data — the same projection the DOM reads, so the picture cannot lie.
  // ---------------------------------------------------------------------------
  const chartCells = useMemo<ChartCell[]>(() => {
    const out: ChartCell[] = [];
    for (let y = 0; y < gridSize; y++) {
      for (let x = 0; x < gridSize; x++) {
        const coordinate = PirateGameManager.coordinateToString({ x, y });
        const cell = cellIndex.get(coordinate);
        const intelState = visibility.getCoordinateIntel(coordinate);
        const owner = cell?.owner;
        out.push({
          // Hidden sectors upload as open, unowned water. The fog shader is a
          // privacy boundary, not a translucent tint over secret terrain.
          type: intelState !== "hidden" && cell?.type ? TERRAIN_INDEX[cell.type] : 0,
          owner: intelState === "hidden" || !owner
            ? "none"
            : currentPlayerPK && owner === currentPlayerPK
              ? "me"
              : currentPlayerPK
                ? "enemy"
                : "other",
          intel: intelState === "current" ? 2 : intelState === "stale" ? 1 : 0,
        });
      }
    }
    return out;
  }, [gridSize, cellIndex, visibility, currentPlayerPK]);

  // One-shot wreck for the sink animation: the fleet list drops health-0
  // ships, so a just-sunk target is re-added from the previous render — only
  // when both ships were on the chart, the attacker still is, and the
  // target's cell is currently lit. Hidden kills stay log lines.
  const previousVisibleShips = useRef<Ship[]>([]);
  useEffect(() => {
    previousVisibleShips.current = visibleShips;
  }, [visibleShips]);
  const wreckRef = useRef<{ eventId: unknown; ship: Ship } | null>(null);

  const chartShips = useMemo<ChartShip[]>(() => {
    const list = visibleShips.filter((ship) => ship.health > 0);
    if (
      lastEvent?.type === "ship_attacked" &&
      lastEvent.data?.targetDestroyed &&
      lastEvent.data?.targetShipId &&
      lastEvent.data?.shipId
    ) {
      if (wreckRef.current && wreckRef.current.eventId !== lastEvent.id) {
        wreckRef.current = null;
      }
      if (!wreckRef.current) {
        const targetId = String(lastEvent.data.targetShipId);
        const attackerId = String(lastEvent.data.shipId);
        const prev = previousVisibleShips.current;
        const target = prev.find((s) => s.id === targetId);
        const cellLit = target
          ? visibility.getCoordinateIntel(
              PirateGameManager.coordinateToString(target.position),
            ) === "current"
          : false;
        if (
          target &&
          prev.some((s) => s.id === attackerId) &&
          list.some((s) => s.id === attackerId) &&
          cellLit
        ) {
          wreckRef.current = { eventId: lastEvent.id, ship: { ...target, health: 0 } };
        }
      }
      if (wreckRef.current && wreckRef.current.eventId === lastEvent.id) {
        list.push(wreckRef.current.ship);
      }
    } else {
      wreckRef.current = null;
    }
    return list.map((ship) => ({
      id: ship.id,
      x: ship.position.x,
      y: ship.position.y,
      kind: ship.type,
      owner: isMyShip(ship) ? ("me" as const) : ("enemy" as const),
      healthPct: Math.max(0, Math.min(1, ship.health / (ship.maxHealth || 1))),
      selected: ship.id === selectedShipId,
      dying: ship.health <= 0,
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastEvent, visibleShips, selectedShipId, currentPlayerPK, visibility]);

  // Roving tabindex: one tab stop for the whole board, arrows move within it.
  // 100 tab stops made the map a keyboard trap.
  const focusCell = useCallback((coordinate: string) => {
    setFocusedCoordinate(coordinate);
    const el = mapRef.current?.querySelector<HTMLElement>(
      `[data-coordinate="${coordinate}"]`,
    );
    el?.focus();
  }, []);

  const handleCellKeyDown = useCallback(
    (e: React.KeyboardEvent, coordinate: string) => {
      const { x, y } = PirateGameManager.stringToCoordinate(coordinate);
      const moves: Record<string, [number, number]> = {
        ArrowUp: [x, y - 1],
        ArrowDown: [x, y + 1],
        ArrowLeft: [x - 1, y],
        ArrowRight: [x + 1, y],
      };
      const next = moves[e.key];
      if (next) {
        e.preventDefault();
        const [nx, ny] = next;
        if (nx >= 0 && ny >= 0 && nx < gridSize && ny < gridSize) {
          focusCell(PirateGameManager.coordinateToString({ x: nx, y: ny }));
        }
        return;
      }
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        handleCellClick(coordinate);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [gridSize, focusCell, isMyTurn, selectedShipId, visibleShips, routeByCoord, onPreview],
  );

  const initialFocus = useMemo(() => {
    const mine = visibleShips.find((s) => isMyShip(s));
    return mine ? PirateGameManager.coordinateToString(mine.position) : "0,0";
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleShips, currentPlayerPK]);

  useEffect(() => {
    setFocusedCoordinate((prev) => (prev === "0,0" ? initialFocus : prev));
  }, [initialFocus]);

  return (
    <div
      className={`relative ${classes.container}`}
      ref={mapRef}
      style={
        voyage
          ? { width: `min(96cqw, ${96 / depth}cqh)`, flexShrink: 0 }
          : fitTable
            ? { width: 'min(96cqw, max(0px, calc(92cqh - 36px)))', flexShrink: 0 }
            : undefined
      }
    >
      {/* The board box. The canvas and the DOM grid share this exact rectangle,
          which is what keeps the 3D picture aligned with the hit targets. */}
      <div
        className={`relative ${chartMode && chartGlReady ? "chart-mode" : ""}`}
        data-camera={chartMode && chartGlReady ? (angled ? "strategic" : "tactical") : undefined}
        style={{
          maxWidth: isMobile ? "min(98vw, 85vh)" : "auto",
          aspectRatio: String(1 / depth),
          margin: "0 auto",
          width: "100%",
        }}
      >
        {chartBooted && (
          <ChartStage
            gridSize={gridSize}
            cells={chartCells}
            ships={chartShips}
            selected={selectedShip ? { x: selectedShip.position.x, y: selectedShip.position.y } : null}
            turnProgress={turnProgress}
            active={chartMode}
            // fitTable locks the picture to the DOM grid immediately — the
            // wide intro glide would leave hit cells misaligned mid-flight.
            glideKey={fitTable ? null : "match-intro"}
            weather={weather}
            lastEvent={lastEvent}
            onGlReady={setChartGlReady}
            openSea={voyage}
            engagement={engagement}
            stormMotion={angled}
            reducedMotion={reducedMotion}
            onEngagementActive={setEngagementActive}
            skipEngagement={skipToken}
            receipt={receipt}
            className="rounded-[3px]"
          />
        )}

        <div
          aria-hidden={drill || undefined}
          className={`grid relative ${classes.grid} ${isMobile ? "mobile-map-grid" : "game-grid"} ${
            chartMode ? "w-full h-full" : ""
          }`}
          // The closeup owns the sea while it plays: backdrop input is inert.
          inert={engagementActive || undefined}
          style={{
            gridTemplateColumns: `repeat(${gridSize}, minmax(0, 1fr))`,
            gridTemplateRows: `repeat(${gridSize}, minmax(0, 1fr))`,
            aspectRatio: chartMode ? undefined : "1",
            // Flat-view-only breathing room; .chart-mode owns its own
            // alignment, so no forced gap/padding in 3D.
            ...(fitTable && !chartMode
              ? {
                  gap: 'clamp(1px, 0.5cqh, 4px)',
                  padding: 'clamp(1px, 0.8cqh, 8px)',
                }
              : {}),
          }}
        >
          {Array.from({ length: totalCells }, (_, index) => {
            const x = index % gridSize;
            const y = Math.floor(index / gridSize);
            const coordinate = PirateGameManager.coordinateToString({ x, y });
            const tacticalState = getTacticalState(coordinate);
            const damagePreview = getDamagePreview(tacticalState.targetShip);
            const intelState = visibility.getCoordinateIntel(coordinate);
            const isScanned = intelState === "current";
            const isStale = intelState === "stale";
            const isFogged = intelState === "hidden";
            const cellData = getCellAt(coordinate);

            const shipHere = getShipAtPosition(coordinate);
            const route = routeByCoord.get(coordinate);
            const cellAriaLabel = buildCellAriaLabel({
              coordinate,
              ship: shipHere,
              isOwnShip: shipHere ? isMyShip(shipHere) : false,
              cell: visibility.getVisibleCell(coordinate),
              intelState,
              currentPlayerPK,
              isMoveOption: tacticalState.isMoveOption,
              isAttackOption: tacticalState.isAttackOption,
              damagePreview,
              isThreatened: tacticalState.isThreatened,
            });

            return (
              <div
                key={coordinate}
                data-coordinate={coordinate}
                aria-label={
                  drill
                    ? undefined
                    : route
                      ? `${cellAriaLabel} — ${route.name.toLowerCase()} route, ${route.gold} gold`
                      : cellAriaLabel
                }
                role={drill ? undefined : "button"}
                tabIndex={drill ? undefined : isMyTurn ? (coordinate === focusedCoordinate ? 0 : -1) : -1}
                onFocus={() => setFocusedCoordinate(coordinate)}
                onKeyDown={(e) => handleCellKeyDown(e, coordinate)}
                className={`
                  territory-cell cursor-pointer
                  ${isMyTurn ? "hover:bg-[var(--p8-lamp)] hover:bg-opacity-20" : ""}
                  ${routePreview === coordinate ? "voyage-route-selected" : ""}
                  ${selectedShipId && getShipAtPosition(coordinate)?.id === selectedShipId ? "ring-2 ring-[var(--p8-lamp)]" : ""}
                  ${tacticalState.isMoveOption ? "ring-1 ring-[var(--p8-signal)] bg-[var(--p8-signal)] bg-opacity-10" : ""}
                  ${tacticalState.isAttackOption ? "ring-2 ring-[var(--p8-threat)] bg-[var(--p8-threat)] bg-opacity-15" : ""}
                  ${!tacticalState.isMoveOption && !tacticalState.isAttackOption && tacticalState.isThreatened ? "threat-zone-cell" : ""}
                  ${isFogged ? "fogged-sector" : isStale ? "stale-sector" : isScanned ? "scanned-sector" : ""}
                  ${classes.button}
                `}
                {...(isMobile ? touchHandlers : {
                  onClick: () => handleCellClick(coordinate),
                  onMouseEnter: (e) => handleCellHover(coordinate, e),
                  onMouseLeave: () => setHoveredCoordinate(null)
                })}
              >
                <div className="cell-content">
                  {getCellContent(coordinate)}
                </div>

                {/* Ownership label — the non-colour signal for territory control. Rendered in
                    both views so the flat view needs no second overlay grid (perf: halves
                    the DOM nodes in flat mode from ~200 to ~100). */}
                {cellData?.owner && !isFogged && (
                  <span className="territory-control-flag">
                    {cellData.isContested
                      ? "HOT"
                      : cellData.owner === currentPlayerPK
                        ? "YOU"
                        : drill
                          ? "REEF"
                          : cellData.owner.startsWith("AI_")
                            ? "AI"
                            : "CAP"}
                  </span>
                )}

                {drill && drillTargets?.[coordinate] && (
                  <span
                    className="pointer-events-none absolute inset-x-0 bottom-0 text-center text-[11px] font-black leading-none"
                    style={{
                      color: "var(--p8-lamp)",
                      textShadow: "0 1px 2px rgba(0,0,0,0.9)",
                      fontFamily: "var(--p8-font-instrument)",
                    }}
                  >
                    {drillTargets[coordinate]}
                  </span>
                )}

                {route && (
                  <span
                    className="voyage-route-flag"
                    aria-hidden="true"
                  >
                    +{route.gold}g
                  </span>
                )}

                {selectedShip && tacticalState.isMoveOption && (
                  <div className="move-range-marker" />
                )}

                {selectedShip && tacticalState.isAttackOption && (
                  <>
                    <div className="attack-range-arc" />
                    <div className="pointer-events-none absolute inset-x-0 top-0 flex justify-center">
                      <div className="rounded-b bg-[var(--p8-threat)] px-1.5 py-0.5 text-[11px] font-black leading-none text-white shadow-lg">
                        {damagePreview ? `~${damagePreview}` : "HIT"}
                      </div>
                    </div>
                  </>
                )}
              </div>
            );
          })}
        </div>

        {/* Conquest overlay removed (perf): the per-cell flag above already carries
            the ownership label in both views. The old second grid doubled the DOM
            nodes and ran an animate-pulse per contested cell. */}
        {null}

        {/* Dotted route preview: the ship the order belongs to, to the
            selected destination only. Non-interactive — it announces, never
            orders. In Blackwater nothing is selected when routes offer, so
            the fallback sloop keeps the original picture. */}
        {routePreview && (() => {
          const origin =
            (selectedShipId
              ? visibleShips.find(
                  (s) =>
                    s.id === selectedShipId && s.health > 0 && isMyShip(s),
                )
              : undefined) ??
            visibleShips.find(
              (s) => s.health > 0 && s.type === "sloop" && isMyShip(s),
            );
          const dest = routeByCoord.get(routePreview);
          if (!origin || !dest) return null;
          const [dx, dy] = dest.coordinate.split(",").map(Number);
          return (
            <svg
              className="voyage-route-line"
              viewBox={`0 0 ${gridSize} ${gridSize}`}
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              <line
                x1={origin.position.x + 0.5}
                y1={origin.position.y + 0.5}
                x2={(dx ?? 0) + 0.5}
                y2={(dy ?? 0) + 0.5}
              />
            </svg>
          );
        })()}

        {/* Skip scene — the only control left live while the closeup plays;
            Escape does the same. Sits outside the inert grid. */}
        {engagementActive && (
          <button
            type="button"
            ref={skipRef}
            onClick={() => setSkipToken((t) => t + 1)}
            onPointerUp={(event) => {
              if (
                event.pointerType === "touch" ||
                event.pointerType === "pen"
              ) {
                event.preventDefault();
                setSkipToken((t) => t + 1);
              }
            }}
            className="voyage-skip-scene touch-manipulation"
          >
            Skip scene
          </button>
        )}
      </div>

      {/* Screen-reader narration for the closeup — the canvas is aria-hidden
          and the grid is inert, so the kill still reaches non-sighted play. */}
      <div role="status" aria-live="polite" className="sr-only">
        {srStatus}
      </div>

      {/* View toggle + the one contextual hint — stowed in the logbook on voyages. */}
      {!voyage && (
      <div
        className="flex items-center justify-center gap-2"
        style={{ marginTop: chartMode ? "6%" : 8 }}
      >
        <button
          type="button"
          onClick={toggleChartMode}
          aria-pressed={chartMode}
          className="p8-instrument inline-flex items-center gap-1.5 px-2 py-1 text-[11px] font-medium text-cyan-100/80 hover:text-white transition-colors"
        >
          <Icon name="palette" size={13} />
          {chartMode ? "Chart table" : "Flat chart"}
          <kbd className="ml-1 rounded bg-slate-800 px-1 text-[10px] text-cyan-200/70">T</kbd>
        </button>
      </div>
      )}

      {/* Tooltip reads the same projection the fog uses — hidden sectors
          stay hidden. Drills get scenery, not intel. */}
      {hoveredCoordinate && !drill && visibility.getVisibleCell(hoveredCoordinate) && (
        <TerritoryTooltip
          type={visibility.getVisibleCell(hoveredCoordinate)!.type as TerritoryCellType}
          position={tooltipPosition}
          isVisible={true}
          portRate={portRate}
        />
      )}

      {/* Selection info - Mobile Optimized */}
      {selectedShipId && !drill && !fitTable && (
        <div className="mt-2 sm:mt-4 p-2 sm:p-3 bg-slate-950/80 border border-cyan-300/50 rounded-lg text-center w-full max-w-xs mx-auto">
          <div className="text-xs sm:text-sm text-cyan-100 font-mono truncate">
            {selectedShip?.type ?? "Ship"} selected
          </div>
          <div className="mt-2 grid grid-cols-3 gap-1 text-[11px] uppercase tracking-wide">
            <span className="rounded border border-cyan-300/30 bg-cyan-300/10 px-1.5 py-1 text-cyan-100">
              Move {selectedShip?.speed ?? "-"}
            </span>
            <span className="rounded border border-red-300/30 bg-red-500/10 px-1.5 py-1 text-red-100">
              Range {selectedShip ? GameBalance.SHIP_BALANCE[selectedShip.type].range : "-"}
            </span>
            <span className="rounded border border-amber-300/30 bg-amber-300/10 px-1.5 py-1 text-amber-100">
              Threat map
            </span>
          </div>
        </div>
      )}

      {/* Hover info - Mobile Optimized */}
      {hoveredCoordinate && !drill && !fitTable && (
        <div className="mt-1 sm:mt-2 p-1.5 sm:p-2 bg-black bg-opacity-50 border border-gray-500 rounded text-center w-full max-w-xs mx-auto">
          <div className="text-xs text-gray-300 truncate">
            Pos: {hoveredCoordinate}
          </div>
          {visibility.getVisibleCell(hoveredCoordinate) && (
            <div className="text-xs text-[var(--p8-signal)] truncate">
              {visibility.getVisibleCell(hoveredCoordinate)?.type}
              {visibility.getVisibleCell(hoveredCoordinate)?.owner && (
                <span className="text-[var(--p8-lamp)]"> (Ctrl)</span>
              )}
            </div>
          )}
          {getShipAtPosition(hoveredCoordinate) && (
            <div className="text-xs text-[var(--p8-threat)] truncate">
              {getShipAtPosition(hoveredCoordinate)!.type} -
              {getShipAtPosition(hoveredCoordinate)!.health}HP
            </div>
          )}
        </div>
      )}
    </div>
  );
}
