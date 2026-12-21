'use client';

/**
 * ChartStage — the captain's chart table.
 *
 * One canvas, one clock, no new dependencies (three is already in the project).
 * This is the *picture*; the DOM grid on top is the *interface*. All hit
 * testing, focus order, aria labels and tooltips stay in the DOM, so adding the
 * 3D layer cannot regress accessibility (DESIGN.md §1, §8.7).
 *
 * Data flow is one-way and dumb: the parent hands over cells, ships and intel,
 * we upload a texture and draw. No game rules live here.
 */

import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import * as THREE from 'three';
import { chartFragment, chartVertex, fogFragment, fogVertex } from './chartShaders';
import { createChartMiniatures } from './chartMiniatures';
import { createFleetRig, type FleetVessel } from './fleetRig';
import { createSettlementFx } from './settlementFx';
import { createStormFront } from './stormFront';
import { durations, prefersReducedMotion } from '@/lib/motion';
import { markBroadsideSeen } from '@/lib/voyageCamera';
import { BLACKWATER_PORT, BLACKWATER_WRECK } from '@/lib/blackwater';
import type { GameEvent, RoundIncome, WeatherEffect } from '@/types/game';

export type ChartOwner = 'none' | 'me' | 'enemy' | 'other';

export interface ChartCell {
  /** 0 water, 1 island, 2 port, 3 treasure, 4 storm, 5 reef, 6 whirlpool */
  type: number;
  owner: ChartOwner;
  /** 0 hidden, 1 stale, 2 current */
  intel: 0 | 1 | 2;
}

export interface ChartShip {
  id: string;
  x: number;
  y: number;
  kind: 'sloop' | 'frigate' | 'galleon' | 'flagship';
  owner: Exclude<ChartOwner, 'none'>;
  /** 0..1 */
  healthPct: number;
  selected?: boolean;
  /** Kept in view briefly after being sunk so the sink reads as a sink. */
  dying?: boolean;
}

export interface ChartStageProps {
  gridSize: number;
  /** Row-major, length gridSize * gridSize. */
  cells: ChartCell[];
  ships: ChartShip[];
  selected?: { x: number; y: number } | null;
  /** 0..1 — how much wick is left. Drives the lantern. */
  turnProgress?: number;
  /** When false the loop stops and the canvas fades out (flat chart view). */
  active?: boolean;
  /**
   * Set to a fresh non-null value (e.g. the match id) to play the 3.4s
   * intro glide (MOTION.md 09 GLIDE) from wide to the fitted framing.
   * Skipped under reduced motion.
   */
  glideKey?: string | number | null;
  /** Active weather on the board — storm whitecaps, fog banks, token heel. */
  weather?: WeatherEffect | null;
  /** Storm arrives as a swept front instead of an eased tint (open-sea only). */
  stormMotion?: boolean;
  /** Latest game event; a visible ship_attacked plays tracer + spray + sink. */
  lastEvent?: GameEvent | null;
  /** Fired once GL is confirmed usable (or not) — DOM tokens stay until then. */
  onGlReady?: (ready: boolean) => void;
  /**
   * One continuous sea: the canvas fills the whole water margin and the
   * shader stretches uUvScale so the playable square still lands under the
   * DOM hit grid. Everything outside the board is open water, no frame.
   */
  openSea?: boolean;
  /**
   * Blackwater closeup mode. A visible kill swaps the top-down ortho for a
   * low perspective shot (MOTION.md: skippable exception, `durations`
   * cinematic/balanced). Absent: the fast 400ms broadside plays as usual.
   */
  engagement?: 'cinematic' | 'balanced' | null;
  /** Reactive reduced-motion flag; rebuilt into the scene on change. */
  reducedMotion?: boolean;
  /** Fired when the closeup opens/closes — PirateMap shows 'Skip scene'. */
  onEngagementActive?: (active: boolean) => void;
  /** Increment to abort a playing closeup (the Skip scene button). */
  skipEngagement?: number;
  /** Latest confirmed round receipt — powers the settlement flourishes. */
  receipt?: RoundIncome;
  className?: string;
}

const OWNER_INDEX: Record<ChartOwner, number> = {
  none: 0,
  me: 1,
  enemy: 2,
  other: 3,
};

const SHIP_SCALE: Record<ChartShip['kind'], number> = {
  sloop: 0.92,
  frigate: 1,
  galleon: 1.18,
  flagship: 1.3,
};

/** Sheet is slightly larger than the playable board so the torn edge sits outside it. */
const SHEET_MARGIN = 1.08;
/** Half the margin, as a fraction of the board box. The canvas overscans by this
 * amount so the shader's inner 10x10 chart lands exactly under the DOM hit grid. */
const CANVAS_OVERSCAN = (SHEET_MARGIN - 1) / 2;
/** High enough that near/far planes never clip token relief. Height does not
 * change framing in an orthographic camera. */
const CAMERA_HEIGHT = 24;

/** WebGL is a hard requirement for the three.js chart. Probe it before
 * touching the renderer: on machines with no or blocked GL (headless flags,
 * locked-down drivers) `new THREE.WebGLRenderer()` throws *inside three*
 * itself, which used to take the whole game down into the error boundary.
 * The DOM hit grid underneath stays fully playable, so we degrade to the
 * flat chart instead of crashing. */
function webglAvailable(): boolean {
  try {
    const canvas = document.createElement('canvas');
    return Boolean(
      canvas.getContext('webgl2') || canvas.getContext('webgl'),
    );
  } catch {
    return false;
  }
}

const isStorm = (w?: WeatherEffect | null) =>
  w?.type === 'storm' && (w.duration ?? 0) > 0;

export default function ChartStage({
  gridSize,
  cells,
  ships,
  selected = null,
  turnProgress = 1,
  active = true,
  glideKey = null,
  weather = null,
  lastEvent = null,
  onGlReady,
  openSea = false,
  engagement = null,
  stormMotion = false,
  reducedMotion,
  onEngagementActive,
  skipEngagement = 0,
  receipt,
  className,
}: ChartStageProps) {
  const hostRef = useRef<HTMLDivElement>(null);

  // Latest props, read by the render loop without re-creating the scene.
  const live = useRef({ selected, turnProgress, gridSize, weather, active, engagement, stormMotion });
  live.current = { selected, turnProgress, gridSize, weather, active, engagement, stormMotion };
  const onEngagementActiveRef = useRef(onEngagementActive);
  onEngagementActiveRef.current = onEngagementActive;

  // Seed values for the init effect, and the current data for later syncs.
  const cellsRef = useRef(cells);
  const shipsRef = useRef(ships);
  const selectedRef = useRef(selected);
  cellsRef.current = cells;
  shipsRef.current = ships;
  selectedRef.current = selected;

  const api = useRef<{
    syncTerrain: (cells: ChartCell[], gridSize: number) => void;
    syncShips: (ships: ChartShip[], selected: { x: number; y: number } | null) => void;
    setActive: (active: boolean) => void;
    startGlide: () => void;
    playAttack: (data: { shipId?: string; targetShipId?: string; targetDestroyed?: boolean }) => void;
    /** Short settlement flourish from a confirmed receipt — see settlementFx. */
    playSettlement: (receipt: RoundIncome) => void;
    endShot: () => void;
  } | null>(null);

  // Rebuild tokens only when something visible about them actually changed.
  // Without this the whole token set is rebuilt on every parent render (the
  // turn clock ticks often), which would reset the bob phase and waste work.
  const shipSignature = useMemo(
    () =>
      ships
        .map((s) => `${s.id}:${s.x}:${s.y}:${s.kind}:${s.owner}:${Math.round(s.healthPct * 20)}`)
        .join('|'),
    [ships],
  );
  const selectionSignature = selected ? `${selected.x},${selected.y}` : '';

  // Set when GL is missing/blocked: the effect below bails out and we render
  // the fallback note instead of a canvas.
  const [webglMissing, setWebglMissing] = useState(false);

  // ---------------------------------------------------------------- scene init
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    if (!webglAvailable()) {
      setWebglMissing(true);
      onGlReady?.(false);
      return;
    }

    // Parent-supplied flag wins; fall back to the OS query on first mount.
    const reduced = reducedMotion ?? prefersReducedMotion();
    const size = live.current.gridSize;

    const scene = new THREE.Scene();
    // Orthographic top-down play camera. A tilted perspective camera projects
    // the square chart as a trapezoid, which cannot line up with the square DOM
    // hit grid; the theatre comes from light, relief, water and fog instead.
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 200);
    camera.up.set(0, 0, -1);

    // Construction itself can still throw (context lost between probe and
    // use, driver quirks) — bail to the flat chart rather than the boundary.
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglMissing(true);
      onGlReady?.(false);
      return;
    }
    onGlReady?.(true);
    // Perf: cap DPR at 1.5. At 1.75 a 1080p canvas shades ~2.7M px/frame on
    // integrated GPUs; 1.5 keeps the chart crisp while cutting shade cost ~25%.
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.domElement.style.cssText =
      'display:block;width:100%;height:100%;transition:opacity 400ms cubic-bezier(.16,1,.3,1)';
    host.appendChild(renderer.domElement);

    // ---- palette, in the renderer's working colour space
    const palette = {
      ink: new THREE.Color('#0b1418'),
      vellum: new THREE.Color('#e8dfc8'),
      brass: new THREE.Color('#9a7b3f'),
      signal: new THREE.Color('#075ba8'), // saturated maritime blue pennant
      threat: new THREE.Color('#d4462a'), // vermilion pennant
      lamp: new THREE.Color('#f0b24a'),
    };

    // ---- table: dark wood under the sheet — omitted on the open sea, where
    // water itself is the backdrop.
    const tableGeo = new THREE.PlaneGeometry(size * 3.4, size * 3.4);
    const tableMat = new THREE.MeshStandardMaterial({
      color: '#3a2c1e',
      roughness: 0.92,
      metalness: 0.0,
    });
    if (!openSea) {
      const table = new THREE.Mesh(tableGeo, tableMat);
      table.rotation.x = -Math.PI / 2;
      table.position.y = -0.03;
      scene.add(table);
    }

    // ---- data textures
    const makeDataTexture = (filter: THREE.MagnificationTextureFilter) => {
      const tex = new THREE.DataTexture(
        new Uint8Array(size * size * 4),
        size,
        size,
        THREE.RGBAFormat,
      );
      tex.minFilter = filter;
      tex.magFilter = filter;
      tex.wrapS = THREE.ClampToEdgeWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
      tex.needsUpdate = true;
      return tex;
    };
    const terrainTex = makeDataTexture(THREE.NearestFilter);
    const intelTex = makeDataTexture(THREE.LinearFilter);

    // ---- the chart sheet
    const chartUniforms = {
      uTerrain: { value: terrainTex },
      uGrid: { value: new THREE.Vector2(size, size) },
      uUvScale: { value: new THREE.Vector2(SHEET_MARGIN, SHEET_MARGIN) },
      uOpenSea: { value: openSea },
      uUnroll: { value: 1 },
      uTime: { value: 0 },
      uLamp: { value: new THREE.Vector2(size * 0.5, size * 0.58) },
      uLampPower: { value: 1 },
      uSelected: { value: new THREE.Vector2(-9, -9) },
      uStorm: { value: 0 },
      uFront: { value: 0 },
      uFog: { value: 0 },
      uCloseup: { value: 0 },
      uBand: { value: -2 },
      uInk: { value: palette.ink },
      uVellum: { value: palette.vellum },
      uBrass: { value: palette.brass },
      uSignal: { value: palette.signal },
      uThreat: { value: palette.threat },
      uLampCol: { value: palette.lamp },
    };

    const chartGeo = new THREE.PlaneGeometry(size * SHEET_MARGIN, size * SHEET_MARGIN);
    const chartMat = new THREE.ShaderMaterial({
      uniforms: chartUniforms,
      vertexShader: chartVertex,
      fragmentShader: chartFragment,
    });
    const chart = new THREE.Mesh(chartGeo, chartMat);
    chart.rotation.x = -Math.PI / 2;
    scene.add(chart);

    // ---- fog layer, a hair above the chart
    const fogUniforms = {
      uIntel: { value: intelTex },
      uGrid: { value: new THREE.Vector2(size, size) },
      uUnroll: { value: 1 },
      uTime: { value: 0 },
      uDensity: { value: 1 },
    };
    const fogGeo = new THREE.PlaneGeometry(size, size);
    const fogMat = new THREE.ShaderMaterial({
      uniforms: fogUniforms,
      vertexShader: fogVertex,
      fragmentShader: fogFragment,
      transparent: true,
      depthWrite: false,
    });
    const fog = new THREE.Mesh(fogGeo, fogMat);
    fog.rotation.x = -Math.PI / 2;
    fog.position.y = 0.012;
    scene.add(fog);

    // ---- light: daylight miniature. An open-sky hemisphere fills the shadow
    // side, a warm directional is the sun; the lantern is now a soft key that
    // still breathes with the turn timer, not the only light in the room.
    scene.add(new THREE.HemisphereLight('#cfeef2', '#6a5a42', 0.9));

    const sun = new THREE.DirectionalLight('#fff1d6', 1.35);
    sun.position.set(-6, 9, -7);
    scene.add(sun);
    const SUN_WARM = new THREE.Color('#fff1d6');
    const SUN_COLD = new THREE.Color('#bbd6fa');

    const lantern = new THREE.PointLight(palette.lamp.clone(), 12, size * 3.2, 1.8);
    lantern.position.set(0, 4.2, 0.8);
    scene.add(lantern);

    // ---- ships
    const tokenRoot = new THREE.Group();
    tokenRoot.position.y = 0.02;
    scene.add(tokenRoot);

    // ---- terrain miniatures (islands, harbors, wrecks) on surveyed cells.
    // Visibility is tied to tokenRoot so relief never appears mid-unroll.
    const minis = createChartMiniatures(size);
    scene.add(minis.root);

    const ringGeo = new THREE.RingGeometry(0.3, 0.365, 40);
    ringGeo.rotateX(-Math.PI / 2);

    // Painted contact shadow: a translucent blue-green patch under each hull
    // grounds the miniature on the water.
    const shadowGeo = new THREE.CircleGeometry(0.34, 24);
    shadowGeo.rotateX(-Math.PI / 2);
    shadowGeo.scale(1.14, 1, 0.53);
    shadowGeo.translate(0.025, 0, 0.046);
    const shipShadowMat = new THREE.MeshBasicMaterial({
      color: '#0d4d4e',
      transparent: true,
      opacity: 0.23,
      depthWrite: false,
    });

    // Combat accents: muzzle flash sphere and tiny spray flecks.
    const beaconFlareGeo = new THREE.SphereGeometry(0.12, 8, 6);
    const fleckGeo = new THREE.PlaneGeometry(0.03, 0.03);
    fleckGeo.rotateX(-Math.PI / 2);

    // Shared wake geometry: a shallow V trailing the hull during a move.
    const wakeGeo = new THREE.BufferGeometry();
    wakeGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(
        [
          -0.28, 0.012, 0, -0.62, 0.012, 0.20, -0.62, 0.012, 0.14,
          -0.28, 0.012, 0, -0.62, 0.012, -0.14, -0.62, 0.012, -0.20,
        ],
        3,
      ),
    );

    const ownerColor = (owner: ChartShip['owner']) =>
      owner === 'me' ? palette.signal : owner === 'enemy' ? palette.threat : palette.brass;

    const swell = (x: number, z: number, t: number) =>
      Math.sin(x * 0.55 + t * 0.8) * 0.6 + Math.sin(z * 0.42 - t * 0.62) * 0.4;

    let gullDisposables: Array<{ dispose: () => void }> = [];
    let tokenDisposables: Array<{ dispose: () => void }> = [];

    // A few gulls wheel over the open margins — scenery outside the playable
    // cells only, never inside the hit grid (no fake units).
    const gullRoot = new THREE.Group();
    const gulls: THREE.Group[] = [];
    if (openSea && !reduced) {
      const gullMat = new THREE.MeshBasicMaterial({ color: '#22343a' });
      const wingGeo = new THREE.BufferGeometry();
      wingGeo.setAttribute(
        'position',
        new THREE.Float32BufferAttribute(
          [0, 0, 0, 0.16, 0.02, 0.06, 0.16, 0.02, -0.02, 0, 0, 0, 0.16, 0.02, 0.02, 0.16, 0.02, -0.06],
          3,
        ),
      );
      wingGeo.computeVertexNormals();
      for (let g = 0; g < 4; g++) {
        const bird = new THREE.Group();
        const wl = new THREE.Mesh(wingGeo, gullMat);
        const wr = new THREE.Mesh(wingGeo, gullMat);
        wr.scale.x = -1;
        bird.add(wl, wr);
        const orbit = size * (0.9 + g * 0.14);
        bird.userData = { orbit, speed: 0.05 + g * 0.013, phase: g * 1.7, wl, wr };
        gulls.push(bird);
        gullRoot.add(bird);
      }
      scene.add(gullRoot);
      gullDisposables = [gullMat, wingGeo];
    }

    // Last *visible* snapshot per ship id — shots and moves are only animated
    // between positions that were actually on the chart, never invented from
    // hidden movement or despawned ships.
    const tokenById = new Map<string, THREE.Group>();
    let prevBoardPositions = new Map<string, { x: number; y: number }>();

    const clearTokens = () => {
      tokenRoot.clear();
      tokenById.clear();
      tokenDisposables.forEach((d) => d.dispose());
      tokenDisposables = [];
    };

    // Transient combat effects (tracer, spray ring). One live set at a time —
    // the next input cuts whatever was still playing.
    let fxObjects: THREE.Object3D[] = [];
    let fxDisposables: Array<{ dispose: () => void }> = [];
    const clearFx = () => {
      fxObjects.forEach((o) => scene.remove(o));
      fxDisposables.forEach((d) => d.dispose());
      fxObjects = [];
      fxDisposables = [];
    };

    // One-shot effect registry, ticked inside the single RAF loop.
    let fx: Array<{ t0: number; dur: number; tick: (ms: number) => void; end: () => void }> = [];

    // The settlement beat lives outside the transient combat registry — it
    // survives a broadside's clearFx but still ends on completion, stale
    // intel, deactivate, hidden tab or teardown.
    let settlement: {
      t0: number;
      cellIndex: number;
      fx: NonNullable<ReturnType<typeof createSettlementFx>>;
    } | null = null;
    const stopSettlement = () => {
      if (!settlement) return;
      scene.remove(settlement.fx.root);
      settlement.fx.end();
      settlement = null;
      delete host.dataset['settlement'];
    };

    /** Attack sequence: lamp tracer over `select`, spray ring + recoil +
     * (for a kill) sink over `impact`. Bounded to the two motion tokens. */
    const fireAttack = (
      ax: number,
      az: number,
      tx: number,
      tz: number,
      attacker: THREE.Group,
      target: THREE.Group | null,
      destroyed: boolean,
    ) => {
      clearFx();
      fx = [];
      const t0 = performance.now();
      const dur = durations.select + durations.impact;

      // Broadside bearing: the guns point at the target, not along the bow.
      const bearing = Math.atan2(az - tz, tx - ax);

      const lineGeo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(ax, 0.24, az),
        new THREE.Vector3(ax, 0.24, az),
      ]);
      const linePos = lineGeo.getAttribute('position') as THREE.BufferAttribute;
      const lineMat = new THREE.LineBasicMaterial({
        color: palette.lamp,
        transparent: true,
        opacity: 0.9,
      });
      const tracer = new THREE.Line(lineGeo, lineMat);
      scene.add(tracer);

      const ringMat = new THREE.MeshBasicMaterial({
        color: palette.vellum,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const spray = new THREE.Mesh(ringGeo, ringMat);
      spray.position.set(tx, 0.05, tz);
      scene.add(spray);

      // Warm muzzle flare on the attacker's gun side — brief and local,
      // inside the existing `select` window, no extra RAF.
      const heading = attacker.rotation.y;
      const muzzleMat = new THREE.MeshBasicMaterial({
        color: palette.lamp,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const muzzle = new THREE.Mesh(beaconFlareGeo, muzzleMat);
      muzzle.position.set(
        ax + Math.cos(bearing) * 0.3,
        0.2,
        az - Math.sin(bearing) * 0.3,
      );
      scene.add(muzzle);

      // Powder puffs: three ivory smoke bulbs blooming off the gun side and
      // drifting leeward over the same select window.
      const puffMat = new THREE.MeshBasicMaterial({
        color: palette.vellum,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const puffs: THREE.Mesh[] = [];
      for (let pk = 0; pk < 3; pk++) {
        const puff = new THREE.Mesh(beaconFlareGeo, puffMat);
        puff.position.set(
          ax + Math.cos(bearing) * (0.22 + pk * 0.07),
          0.16 + pk * 0.03,
          az - Math.sin(bearing) * (0.22 + pk * 0.07),
        );
        puff.scale.setScalar(0.05 / 0.12);
        puff.userData['drift'] = 0.06 + pk * 0.05;
        scene.add(puff);
        puffs.push(puff);
      }

      // Spray flecks at the impact point during the `impact` window.
      const fleckMat = new THREE.MeshBasicMaterial({
        color: palette.vellum,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const flecks: THREE.Mesh[] = [];
      const fleckSeed = ax * 13 + tz * 7;
      for (let f = 0; f < 5; f++) {
        const fm = new THREE.Mesh(fleckGeo, fleckMat);
        const a = (fleckSeed + f * 2.4) % (Math.PI * 2);
        fm.position.set(tx, 0.05, tz);
        fm.userData['dx'] = Math.cos(a) * 0.18;
        fm.userData['dz'] = Math.sin(a) * 0.18;
        fm.userData['dy'] = 0.1 + ((fleckSeed + f) % 3) * 0.05;
        scene.add(fm);
        flecks.push(fm);
      }

      fxObjects = [tracer, spray, muzzle, ...puffs, ...flecks];
      fxDisposables = [lineGeo, lineMat, ringMat, muzzleMat, puffMat, fleckMat];

      attacker.userData['recoil'] = { t0, bearing };
      if (destroyed && target) {
        target.visible = true;
        target.userData['sink'] = { t0: t0 + durations.select, drop: 0.45 };
      }

      fx.push({
        t0,
        dur,
        tick: (ms) => {
          const tk = Math.min(1, ms / durations.select);
          // The shot draws itself: the tracer extends from muzzle to impact
          // over the select window, then fades.
          linePos.setXYZ(1, ax + (tx - ax) * tk, 0.24, az + (tz - az) * tk);
          linePos.needsUpdate = true;
          lineMat.opacity = 0.9 * (1 - tk);
          // Muzzle flare: sharp attack, fast decay, small scale bloom.
          const mk = tk;
          muzzleMat.opacity = mk < 0.25 ? mk * 4 * 0.9 : 0.9 * (1 - mk);
          muzzle.scale.setScalar(0.4 + mk * 0.9);
          // Powder puffs bloom to .15 radius and drift leeward as they thin.
          puffMat.opacity = Math.max(0, Math.min(0.5, tk < 0.3 ? tk * 1.7 : 0.5 * (1 - tk)));
          for (const puff of puffs) {
            const drift = puff.userData['drift'] as number;
            puff.position.x = ax + Math.cos(bearing) * (0.22 + drift * tk)
              - Math.sin(bearing) * drift * 0.6 * tk;
            puff.position.z = az - Math.sin(bearing) * (0.22 + drift * tk)
              - Math.cos(bearing) * drift * 0.6 * tk;
            puff.position.y = 0.16 + drift * tk;
            puff.scale.setScalar((0.05 + 0.1 * tk) / 0.12);
          }
          // The hull yaws under the broadside — one rock, back to rest.
          const yawDelta = Math.atan2(
            Math.sin(bearing + Math.PI / 2 - heading),
            Math.cos(bearing + Math.PI / 2 - heading),
          );
          attacker.rotation.y = heading + yawDelta * Math.sin((Math.PI * ms) / dur);
          const rk = Math.max(0, Math.min(1, (ms - durations.select) / durations.impact));
          ringMat.opacity = rk <= 0 || rk >= 1 ? 0 : 0.55 * (1 - rk);
          spray.scale.setScalar(0.6 + rk * 3.2);
          // Flecks arc outward and fade with the spray.
          fleckMat.opacity = rk <= 0 || rk >= 1 ? 0 : 0.7 * (1 - rk);
          for (const fm of flecks) {
            fm.position.set(
              tx + (fm.userData['dx'] as number) * rk,
              0.05 + (fm.userData['dy'] as number) * rk * (1 - rk) * 4,
              tz + (fm.userData['dz'] as number) * rk,
            );
          }
        },
        end: () => {
          // Duration is a ceiling, not a promise — settle the hull explicitly.
          attacker.rotation.y = heading;
          clearFx();
        },
      });
    };

    // ------------------------------------------------------------------
    // Cinematic broadside (Blackwater only). A separate perspective camera
    // cuts to a low broadside view of both hulls; the ortho play camera is
    // untouched so the return is exact. Esc / Skip / unmount / hiding the
    // tab / resize all end it through endShot.
    // ------------------------------------------------------------------
    const persp = new THREE.PerspectiveCamera(34, 1, 0.05, 400);
    const shotCenter = new THREE.Vector3();
    let shot: {
      kind: 'cinematic' | 'balanced';
      t0: number;
      dur: number;
      cam0: THREE.Vector3;
      outDir: THREE.Vector3;
      distance: number;
      width: number;
      height: number;
    } | null = null;
    let pendingShipSync: {
      list: ChartShip[];
      sel: { x: number; y: number } | null;
    } | null = null;

    const endShot = () => {
      if (!shot) return;
      shot = null;
      delete host.dataset['engagement'];
      onEngagementActiveRef.current?.(false);
      window.removeEventListener('keydown', onShotKey, true);
      chartUniforms.uCloseup.value = 0;
      fog.visible = true;
      gullRoot.visible = true;
      clearFx();
      fx = [];
      fitCamera();
      // Fresh token set on every exit — skipped or finished alike — so a
      // wreck deferred mid-shot never materialises on the chart afterwards.
      const next = pendingShipSync;
      pendingShipSync = null;
      buildTokens(next?.list ?? shipsRef.current, next ? next.sel : selectedRef.current ?? null);
    };

    const onShotKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        endShot();
      }
    };

    /**
     * The closeup's extended effect pass: staggered muzzle flashes, tracer in
     * the first 160ms (real audio timing preserved — it fires with the event),
     * spray + leeward powder, the target heeling and sinking across the middle
     * 55%, and a lingering arrival ring. Same actors, same renderer.
     */
    const fireCinematic = (
      ax: number,
      az: number,
      tx: number,
      tz: number,
      attacker: THREE.Group,
      target: THREE.Group,
      dur: number,
    ) => {
      clearFx();
      fx = [];
      const t0 = performance.now();
      const bearing = Math.atan2(az - tz, tx - ax);

      const lineGeo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(ax, 0.24, az),
        new THREE.Vector3(ax, 0.24, az),
      ]);
      const linePos = lineGeo.getAttribute('position') as THREE.BufferAttribute;
      const lineMat = new THREE.LineBasicMaterial({
        color: palette.lamp,
        transparent: true,
        opacity: 0.9,
      });
      const tracer = new THREE.Line(lineGeo, lineMat);
      scene.add(tracer);

      // Three muzzle flares staggered along the hull's gun side — each with
      // its own material so the stagger can decay them independently.
      const muzzles: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial }[] = [];
      for (let mi = 0; mi < 3; mi++) {
        const mm = new THREE.MeshBasicMaterial({
          color: palette.lamp,
          transparent: true,
          opacity: 0,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        });
        const m = new THREE.Mesh(beaconFlareGeo, mm);
        const along = (mi - 1) * 0.115;
        m.position.set(
          ax + Math.cos(bearing) * 0.28 - Math.sin(bearing) * along,
          0.16,
          az - Math.sin(bearing) * 0.28 - Math.cos(bearing) * along,
        );
        scene.add(m);
        muzzles.push({ mesh: m, mat: mm });
      }

      const sprayMat = new THREE.MeshBasicMaterial({
        color: palette.vellum,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const spray = new THREE.Mesh(ringGeo, sprayMat);
      spray.position.set(tx, 0.05, tz);
      scene.add(spray);

      // A second, slower ring that keeps expanding after the spray dies.
      const lateRingMat = sprayMat.clone();
      const lateRing = new THREE.Mesh(ringGeo, lateRingMat);
      lateRing.position.set(tx, 0.045, tz);
      scene.add(lateRing);

      const puffMat = new THREE.MeshBasicMaterial({
        color: palette.vellum,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const puffs: THREE.Mesh[] = [];
      for (let pk = 0; pk < 4; pk++) {
        const puff = new THREE.Mesh(beaconFlareGeo, puffMat);
        puff.position.set(
          ax + Math.cos(bearing) * (0.22 + pk * 0.07),
          0.16 + pk * 0.03,
          az - Math.sin(bearing) * (0.22 + pk * 0.07),
        );
        puff.scale.setScalar(0.05 / 0.12);
        puff.userData['drift'] = 0.08 + pk * 0.06;
        scene.add(puff);
        puffs.push(puff);
      }

      const fleckMat = new THREE.MeshBasicMaterial({
        color: palette.vellum,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const flecks: THREE.Mesh[] = [];
      const fleckSeed = ax * 13 + tz * 7;
      for (let f = 0; f < 7; f++) {
        const fm = new THREE.Mesh(fleckGeo, fleckMat);
        const a = (fleckSeed + f * 2.4) % (Math.PI * 2);
        fm.position.set(tx, 0.05, tz);
        fm.userData['dx'] = Math.cos(a) * 0.3;
        fm.userData['dz'] = Math.sin(a) * 0.3;
        fm.userData['dy'] = 0.12 + ((fleckSeed + f) % 3) * 0.06;
        scene.add(fm);
        flecks.push(fm);
      }

      // Splinters: walnut shards burst off the stricken hull, arc out and
      // settle as drifting flotsam; a taller spray crest crowns the hit.
      const timberMat = new THREE.MeshStandardMaterial({ color: '#4a2e1c', roughness: 0.85 });
      const timberGeo = new THREE.BoxGeometry(0.05, 0.013, 0.012);
      const timbers: THREE.Mesh[] = [];
      for (let tb = 0; tb < 6; tb++) {
        const tm = new THREE.Mesh(timberGeo, timberMat);
        const a = (fleckSeed * 1.7 + tb * 1.05) % (Math.PI * 2);
        tm.userData['dx'] = Math.cos(a) * (0.22 + (tb % 3) * 0.08);
        tm.userData['dz'] = Math.sin(a) * (0.22 + (tb % 3) * 0.08);
        tm.userData['spin'] = 3 + tb;
        tm.position.set(tx, 0.1, tz);
        scene.add(tm);
        timbers.push(tm);
      }
      const crestMat = new THREE.MeshBasicMaterial({
        color: palette.vellum,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const crests: THREE.Mesh[] = [];
      for (let cf = 0; cf < 5; cf++) {
        const cm = new THREE.Mesh(fleckGeo, crestMat);
        const a = (fleckSeed * 0.7 + cf * 1.9) % (Math.PI * 2);
        cm.userData['dx'] = Math.cos(a) * 0.16;
        cm.userData['dz'] = Math.sin(a) * 0.16;
        cm.userData['dy'] = 0.3 + (cf % 3) * 0.08;
        cm.scale.setScalar(1.8);
        cm.position.set(tx, 0.05, tz);
        scene.add(cm);
        crests.push(cm);
      }

      fxObjects = [tracer, spray, lateRing, ...muzzles.map((m) => m.mesh), ...puffs, ...flecks, ...timbers, ...crests];
      fxDisposables = [lineGeo, lineMat, sprayMat, lateRingMat, ...muzzles.map((m) => m.mat), puffMat, fleckMat, timberMat, timberGeo, crestMat];

      attacker.userData['recoil'] = { t0: t0 + 160, bearing };
      target.visible = true;
      // Slow capsize: the target heels and slips under across the middle 55%.
      // Broadside, not bow-on: the firing ship heels so her gun deck — and the
      // sails' painted face — stay open to the camera for the whole shot.
      const restRot = (attacker.userData['restRot'] as number) ?? attacker.rotation.y;
      attacker.userData['restRot'] = bearing + Math.PI / 2;
      attacker.rotation.y = attacker.userData['restRot'] as number;
      attacker.userData['savedRest'] = restRot;
      // Slow capsize: the target heels and slips under across the middle 55%.
      target.userData['sink'] = { t0: t0 + dur * 0.22, dur: dur * 0.55, drop: 0.59 };

      fx.push({
        t0,
        dur,
        tick: (ms) => {
          // Tracer draws muzzle→impact across the first 160ms, then is gone.
          const tk = Math.min(1, ms / 160);
          linePos.setXYZ(1, ax + (tx - ax) * tk, 0.24, az + (tz - az) * tk);
          linePos.needsUpdate = true;
          lineMat.opacity = 0.95 * (1 - tk);
          // Staggered muzzle trio: sharp attack, fast decay each — windows
          // offset along the hull so the broadside rolls gun to gun.
          muzzles.forEach(({ mesh, mat }, mi) => {
            const mk = Math.max(0, Math.min(1, ms / 160 - mi * 0.3));
            mat.opacity = mk <= 0 ? 0 : mk < 0.25 ? mk * 4 * 0.95 : 0.95 * (1 - mk);
            mesh.scale.setScalar(0.35 + mk * 1.05);
          });
          // Powder drifts leeward for ~0.9s of the shot.
          const pk = Math.max(0, Math.min(1, (ms - 160) / 900));
          puffMat.opacity = Math.max(0, Math.min(0.55, pk < 0.3 ? pk * 1.8 : 0.55 * (1 - pk)));
          for (const puff of puffs) {
            const drift = puff.userData['drift'] as number;
            puff.position.x = ax + Math.cos(bearing) * (0.22 + drift * pk)
              - Math.sin(bearing) * drift * 0.6 * pk;
            puff.position.z = az - Math.sin(bearing) * (0.22 + drift * pk)
              - Math.cos(bearing) * drift * 0.6 * pk;
            puff.position.y = 0.16 + drift * pk;
            puff.scale.setScalar((0.05 + 0.14 * pk) / 0.12);
          }
          // Impact windows open after the tracer lands (160ms), not at t0.
          const rk = Math.max(0, Math.min(1, (ms - 160) / 600));
          sprayMat.opacity = rk <= 0 || rk >= 1 ? 0 : 0.6 * (1 - rk);
          spray.scale.setScalar(0.6 + rk * 3.4);
          const lk = Math.max(0, Math.min(1, (ms - dur * 0.3) / (dur * 0.6)));
          lateRingMat.opacity = lk <= 0 || lk >= 1 ? 0 : 0.4 * (1 - lk);
          lateRing.scale.setScalar(0.8 + lk * 4.4);
          const fk = Math.max(0, Math.min(1, (ms - 160) / 700));
          fleckMat.opacity = fk <= 0 || fk >= 1 ? 0 : 0.7 * (1 - fk);
          for (const fm of flecks) {
            fm.position.set(
              tx + (fm.userData['dx'] as number) * fk,
              0.05 + (fm.userData['dy'] as number) * fk * (1 - fk) * 4,
              tz + (fm.userData['dz'] as number) * fk,
            );
          }
          // Splinters fly early, splash down and bob as flotsam to the end.
          const tk2 = Math.max(0, Math.min(1, ms / 520));
          for (const tm of timbers) {
            const dx = tm.userData['dx'] as number;
            const dz = tm.userData['dz'] as number;
            const arc = Math.max(0, 1 - tk2 * tk2);
            tm.position.set(
              tx + dx * tk2,
              0.1 + arc * 0.22 + Math.sin(ms / 260 + dx * 40) * 0.012 * tk2,
              tz + dz * tk2,
            );
            tm.rotation.y = (tm.userData['spin'] as number) * tk2 * 0.9;
            tm.rotation.z = arc * (tm.userData['spin'] as number) * 0.4;
          }
          // The crest: a second, taller spray burst arcing over the wreck.
          const ck = Math.max(0, Math.min(1, (ms - 120) / 780));
          crestMat.opacity = ck <= 0 || ck >= 1 ? 0 : 0.85 * (1 - ck);
          for (const cm of crests) {
            cm.position.set(
              tx + (cm.userData['dx'] as number) * ck,
              0.05 + (cm.userData['dy'] as number) * ck * (1 - ck) * 4,
              tz + (cm.userData['dz'] as number) * ck,
            );
          }
        },
        end: () => {
          const saved = attacker.userData['savedRest'] as number | undefined;
          if (saved !== undefined) attacker.userData['restRot'] = saved;
          attacker.rotation.y = attacker.userData['restRot'] as number;
          delete attacker.userData['savedRest'];
          endShot();
        },
      });
    };

    /** Cut to the closeup: perspective camera, grid/symbology faded out via
     * uCloseup, sea plane stretched so the low frustum never sees an edge. */
    const startShot = (
      kind: 'cinematic' | 'balanced',
      ax: number,
      az: number,
      tx: number,
      tz: number,
      attacker: THREE.Group,
      target: THREE.Group,
    ) => {
      const dur = kind === 'cinematic' ? durations.cinematic : durations.balanced;
      const now = performance.now();
      shotCenter.set((ax + tx) / 2, 0.14, (az + tz) / 2);
      const side = new THREE.Vector3(-(tz - az), 0, tx - ax).normalize();
      if (side.z < 0) side.negate();
      const rect = host.getBoundingClientRect();
      const aspect = rect.width && rect.height ? rect.width / rect.height : 1;
      const elev = ((kind === 'cinematic' ? 25 : 40) * Math.PI) / 180;
      let distance =
        (Math.hypot(tx - ax, tz - az) + 1.65) /
        (2 * Math.tan((17 * Math.PI) / 180) * Math.min(aspect, 1.6));
      distance = Math.max(distance, 3.3);
      // Broadside line, eased slightly off axis so masts don't overlap.
      const dir = side.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), 0.18);
      const camPos = shotCenter
        .clone()
        .addScaledVector(dir, distance * Math.cos(elev));
      camPos.y = 0.14 + distance * Math.sin(elev);
      persp.aspect = aspect;
      persp.updateProjectionMatrix();
      persp.position.copy(camPos);
      persp.lookAt(shotCenter);

      // The sea has to fill a near-horizon frustum: stretch the plane, fade
      // the chart symbology, hide fog and gulls for the shot's duration.
      chart.scale.multiplyScalar(12);
      (chartUniforms.uUvScale.value as THREE.Vector2).multiplyScalar(12);
      chartUniforms.uCloseup.value = 1;
      fog.visible = false;
      gullRoot.visible = false;

      shot = {
        kind,
        t0: now,
        dur,
        cam0: camPos.clone(),
        outDir: dir.clone(),
        distance,
        width: rect.width,
        height: rect.height,
      };
      host.dataset['engagement'] = kind;
      onEngagementActiveRef.current?.(true);
      // The "seen a broadside" flag is only recorded once the shot is truly
      // on screen — a skipped-before-start shot doesn't count.
      if (kind === 'cinematic') markBroadsideSeen();
      window.addEventListener('keydown', onShotKey, true);

      fireCinematic(ax, az, tx, tz, attacker, target, dur);
    };

    const buildTokens = (list: ChartShip[], sel: { x: number; y: number } | null) => {
      // Snapshot where everything stood before striking the set.
      prevBoardPositions = new Map(
        [...tokenById.entries()].map(([id, g]) => [
          id,
          { x: g.userData['boardX'] as number, y: g.userData['boardY'] as number },
        ]),
      );
      clearTokens();
      const half = (size - 1) / 2;
      const enemies = list.filter((s) => s.owner === 'enemy' && !s.dying);
      const now = performance.now();

      for (const ship of list) {
        const group = new THREE.Group();
        const base = ownerColor(ship.owner).clone();
        // The fleet family builds every token — lofted hull, cambered cloth,
        // faction pennant — one shared rig the chart and the harbor both use.
        const vessel = createFleetRig(
          ship.kind,
          base,
          ship.owner === 'enemy',
          ship.healthPct,
        );

        const shadow = new THREE.Mesh(shadowGeo, shipShadowMat);
        shadow.position.y = 0.018;
        group.add(vessel.root, shadow);
        group.scale.setScalar((SHIP_SCALE[ship.kind] ?? 1) * (ship.dying ? 0.8 : 1));
        const baseScale = group.scale.x;
        // Wreck tokens stay hidden until fireAttack surfaces them — no red
        // speck lingering where a ship sank an event ago.
        group.visible = !ship.dying;

        // Heading: bow toward the nearest enemy reads as intent without needing
        // a heading field in the game state.
        let heading = ship.owner === 'enemy' ? Math.PI : 0;
        if (ship.owner !== 'enemy' && enemies.length) {
          const nearest = enemies.reduce((a, b) => {
            const da = (a.x - ship.x) ** 2 + (a.y - ship.y) ** 2;
            const db = (b.x - ship.x) ** 2 + (b.y - ship.y) ** 2;
            return db < da ? b : a;
          });
          heading = Math.atan2(-(nearest.y - ship.y), nearest.x - ship.x);
        }
        group.rotation.y = heading;

        const prev = prevBoardPositions.get(ship.id);
        const moved =
          !reduced && prev !== undefined && (prev.x !== ship.x || prev.y !== ship.y);
        const start = moved ? prev! : { x: ship.x, y: ship.y };
        group.position.set(start.x - half, 0, start.y - half);
        const isSelected =
          ship.selected || (!!sel && sel.x === ship.x && sel.y === ship.y);
        group.userData = {
          shipId: ship.id,
          boardX: ship.x,
          boardY: ship.y,
          baseScale,
          phase: (ship.id.charCodeAt(0) + ship.x * 3 + ship.y * 7) % 100,
          selected: isSelected,
          dying: !!ship.dying,
          restRot: heading,
          vessel,
        };

        if (moved) {
          // Interpolate from the last visible berth over durations.move, with
          // a fading V wake trailing behind the hull.
          const wakeMat = new THREE.MeshBasicMaterial({
            color: palette.vellum,
            transparent: true,
            opacity: 0.45,
            depthWrite: false,
          });
          const wake = new THREE.Mesh(wakeGeo, wakeMat);
          group.add(wake);
          group.userData['moveAnim'] = {
            fx: prev!.x - half,
            fz: prev!.y - half,
            tx: ship.x - half,
            tz: ship.y - half,
            t0: now,
            wakeMat,
            wake,
          };
          tokenDisposables.push(wakeMat);
        }

        if (isSelected) {
          const ringMat = new THREE.MeshBasicMaterial({
            color: palette.lamp,
            transparent: true,
            opacity: 0.85,
            side: THREE.DoubleSide,
          });
          const ring = new THREE.Mesh(ringGeo, ringMat);
          ring.position.y = 0.005;
          group.add(ring);
          tokenDisposables.push(ringMat);
        }

        tokenRoot.add(group);
        tokenById.set(ship.id, group);
        tokenDisposables.push(vessel);
      }
    };

    /** Play the attack sequence for a visible ship_attacked event. Requires
     * both ships to have been on the chart before and the attacker on it now —
     * otherwise the event stays a log line, not an invented shot. */
    const playAttack = (data: { shipId?: string; targetShipId?: string; targetDestroyed?: boolean }) => {
      if (reduced || !data.shipId || !data.targetShipId) return;
      const attacker = tokenById.get(data.shipId);
      const target = tokenById.get(data.targetShipId);
      if (!attacker || !target) return;
      if (!prevBoardPositions.has(data.shipId) || !prevBoardPositions.has(data.targetShipId)) return;
      const ax = attacker.userData['boardX'] - (size - 1) / 2;
      const az = attacker.userData['boardY'] - (size - 1) / 2;
      const tx = target.userData['boardX'] - (size - 1) / 2;
      const tz = target.userData['boardY'] - (size - 1) / 2;
      // The closeup is a Blackwater privilege: a confirmed visible kill, an
      // engaged mode, the chart actually on screen and the tab not hidden.
      const mode = live.current.engagement;
      if (
        mode &&
        data.targetDestroyed &&
        live.current.active &&
        !document.hidden &&
        !document.querySelector('dialog[open]') &&
        !shot
      ) {
        startShot(mode, ax, az, tx, tz, attacker, target);
        return;
      }
      fireAttack(
        ax,
        az,
        tx,
        tz,
        attacker,
        target,
        !!data.targetDestroyed,
      );
    };

    // ---- camera framing: fit the physical sheet exactly. The canvas overscans
    // by the sheet margin, so the shader's inner playable chart lands under the
    // DOM hit grid. In an orthographic top-down camera that alignment is affine
    // and stable; a tilted camera would project the square board as a trapezoid.
    const camRest = new THREE.Vector3(0, CAMERA_HEIGHT, 0);
    const fitCamera = () => {
      const rect = host.getBoundingClientRect();
      const board = host.parentElement!.getBoundingClientRect();
      if (!rect.width || !rect.height || !board.width || !board.height) return;
      const w = rect.width;
      const h = rect.height;
      const aspect = w / h;
      const need = size * SHEET_MARGIN;

      // A resize mid-closeup collapses the shot rather than leave a stale frame.
      if (shot) {
        // Fractional order-tray reflow isn't a viewport change.
        if (Math.abs(w - shot.width) < 1 && Math.abs(h - shot.height) < 1) return;
        endShot();
        return;
      }
      let halfW = need / 2;
      let halfH = need / 2;
      camRest.set(0, CAMERA_HEIGHT, 0);
      if (openSea) {
        // Strategic pitch: the board box is wider than tall (aspect 1/depth),
        // so tilt the ortho camera to match — the sea plane stays affine with
        // the DOM hit grid. Tactical mode's square board gives pitch = 90°.
        const sx = rect.width / board.width;
        const sy = rect.height / board.height;
        const pitch = Math.asin(Math.min(1, board.height / board.width));
        halfW = (size * sx) / 2;
        halfH = (size * sy * Math.sin(pitch)) / 2;
        camRest.set(0, CAMERA_HEIGHT * Math.sin(pitch), CAMERA_HEIGHT * Math.cos(pitch));
        chart.scale.set(sx / SHEET_MARGIN, sy / SHEET_MARGIN, 1);
        (chartUniforms.uUvScale.value as THREE.Vector2).set(sx, sy);
        renderer.setPixelRatio(
          Math.min(
            window.devicePixelRatio || 1,
            1.5,
            Math.sqrt(1850000 / (rect.width * rect.height)),
          ),
        );
      } else if (aspect >= 1) {
        halfW = halfH * aspect;
      } else {
        halfH = halfW / aspect;
      }

      camera.left = -halfW;
      camera.right = halfW;
      camera.top = halfH;
      camera.bottom = -halfH;
      camera.position.copy(camRest);
      camera.lookAt(0, 0, 0);
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
    };

    fitCamera();

    // ---- data upload
    const syncTerrain = (list: ChartCell[], n: number) => {
      const terrain = new Uint8Array(n * n * 4);
      const intel = new Uint8Array(n * n * 4);
      for (let y = 0; y < n; y++) {
        for (let x = 0; x < n; x++) {
          const src = y * n + x;
          // Texture v=0 is the bottom of the plane; row A is the top of the board.
          const dst = ((n - 1 - y) * n + x) * 4;
          const cell = list[src];
          if (!cell) continue;
          terrain[dst + 0] = (cell.type + 1) * 16;
          terrain[dst + 1] = OWNER_INDEX[cell.owner] * 32;
          terrain[dst + 2] = Math.round((cell.intel / 2) * 255);
          terrain[dst + 3] = 255;
          intel[dst + 2] = Math.round((cell.intel / 2) * 255);
          intel[dst + 3] = 255;
        }
      }
      (terrainTex.image.data as Uint8Array).set(terrain);
      (intelTex.image.data as Uint8Array).set(intel);
      terrainTex.needsUpdate = true;
      intelTex.needsUpdate = true;
      minis.sync(list);
    };

    // No pointer parallax in play: moving the camera would move the picture away
    // from the invisible DOM hit cells. Ambient life comes from water, fog, and
    // the lantern instead.
    // ---- resize: the sea fills the water cell, so the board box can move
    // independently — watch both and keep the picture affine-aligned.
    const ro = new ResizeObserver(fitCamera);
    ro.observe(host);
    if (openSea && host.parentElement) ro.observe(host.parentElement);

    let lastWeatherType = live.current.weather?.type ?? null;
    let weatherBandT0 = -1;

    // 14 STORM-FRONT controller — resets on every mode/visibility edge so a
    // hidden or tactical session can never queue a stale sweep.
    const front = createStormFront(isStorm(live.current.weather));
    const resetFront = () => {
      front.reset(isStorm(live.current.weather));
      lastWeatherType = live.current.weather?.type ?? null;
      weatherBandT0 = -1;
      chartUniforms.uStorm.value = isStorm(live.current.weather) ? 1 : 0;
      chartUniforms.uBand.value = -2;
      delete host.dataset['stormFront'];
    };

    const onVisibility = () => {
      if (document.hidden) {
        endShot();
        stopSettlement();
      }
      resetFront();
    };
    document.addEventListener('visibilitychange', onVisibility);

    // ---- the loop
    const clock = new THREE.Clock();
    let elapsed = 0;
    const lampTarget = new THREE.Vector3();

    // Intro glide state (MOTION.md 09 GLIDE, 3400ms linear). Null when idle.
    const glide = {
      active: false,
      t0: 0,
    };
    const GLIDE_MS = 3400;
    // 03 UNROLL runs inside the glide's first 1200ms: the chart lays itself
    // while the camera is still wide, so tokens settle onto a finished table.
    const UNROLL_MS = 1200;
    // Token set-down after the unroll (02 SET-DOWN, 320ms ease-out, no bounce).
    const SET_DOWN_MS = 320;
    let tokensDropT0 = -1;

    const render = () => {
      const dt = Math.min(clock.getDelta(), 0.05);
      const t = reduced ? 0 : (elapsed += dt);
      const { selected: liveSel, turnProgress: progress } = live.current;

      // The wick still burns down with the turn timer, but in daylight it is a
      // mood, not the illumination — small dim, no red panic flicker.
      const wick = THREE.MathUtils.clamp(progress, 0, 1);
      const flicker = reduced ? 1 : 1 + 0.02 * Math.sin(t * 11.3) + 0.012 * Math.sin(t * 17.7);
      lantern.intensity = (5 + 9 * wick) * flicker;
      lantern.color.copy(palette.lamp).lerp(palette.threat, (1 - wick) * 0.35);

      chartUniforms.uTime.value = t;
      chartUniforms.uLampPower.value = (0.25 + 0.5 * wick) * flicker;
      fogUniforms.uTime.value = t;
      fogUniforms.uDensity.value = 0.85 + 0.15 * wick;

      // Weather uniforms ease in/out so the sea never flashes; a hand-off
      // sweeps a travelling shadow band across first, and the sun's key eases
      // down for storm, up a touch for fog.
      const w = live.current.weather;
      const stormK = isStorm(w);
      const fogK = w && w.duration > 0 && w.type === 'fog' ? 1 : 0;
      const ease = reduced ? 1 : Math.min(1, dt * 3);
      // 14 STORM-FRONT: a confirmed storm sweeps the open sea once — the
      // shader drives the wall off uFront; ships gust as it crosses them.
      // Suppressed (reduced/tactical/flat/hidden/inactive) snaps to rest.
      const frontProgress = front.sample(
        performance.now(),
        stormK,
        openSea &&
          live.current.active &&
          live.current.stormMotion &&
          !reduced &&
          !document.hidden,
        !!shot,
      );
      const sweeping = frontProgress > 0 && frontProgress < 1;
      if (sweeping && !host.hasAttribute('data-storm-front'))
        host.dataset['stormFront'] = 'active';
      else if (!sweeping && host.hasAttribute('data-storm-front'))
        delete host.dataset['stormFront'];
      const stormStrength =
        !stormK && !reduced && live.current.stormMotion
          ? chartUniforms.uStorm.value * (1 - ease)
          : THREE.MathUtils.smoothstep(frontProgress, 0.1, 0.88);
      chartUniforms.uStorm.value = stormStrength;
      chartUniforms.uFront.value = frontProgress;
      chartUniforms.uFog.value += (fogK - chartUniforms.uFog.value) * ease;
      if ((w?.type ?? null) !== lastWeatherType) {
        lastWeatherType = w?.type ?? null;
        // The travelling band marks only non-storm weather changes; the
        // storm's own front replaces it so the sea never double-sweeps.
        weatherBandT0 =
          w && w.duration > 0 && !reduced && w.type !== 'storm'
            ? performance.now()
            : -1;
        chartUniforms.uBand.value = -2;
      }
      if (weatherBandT0 >= 0) {
        const bk = (performance.now() - weatherBandT0) / durations.unroll;
        chartUniforms.uBand.value = bk >= 1 ? -2 : -1 + (size + 2) * bk;
        if (bk >= 1) weatherBandT0 = -1;
      }
      const sunTarget = (fogK ? 1.1 : 1.35) - stormStrength * 0.58;
      sun.intensity = reduced
        ? sunTarget
        : sun.intensity + (sunTarget - sun.intensity) * Math.min(1, dt * 2.2);
      sun.color.copy(SUN_WARM).lerp(SUN_COLD, stormStrength);

      // The lamp follows the selected cell, so the chart is lit where you act.
      // Cell y runs down the board; the shader's p.y runs bottom-to-top — flip.
      if (liveSel) {
        chartUniforms.uLamp.value.set(liveSel.x + 0.5, size - liveSel.y - 0.5);
        chartUniforms.uSelected.value.set(liveSel.x + 0.5, size - liveSel.y - 0.5);
        lampTarget.set(liveSel.x - (size - 1) / 2, 4.2, liveSel.y - (size - 1) / 2);
      } else {
        chartUniforms.uLamp.value.set(size * 0.5, size * 0.58);
        chartUniforms.uSelected.value.set(-9, -9);
        lampTarget.set(0, 4.2, 0.8);
      }
      lantern.position.lerp(lampTarget, 1 - Math.pow(0.001, dt));

      // Intro glide: a top-down zoom/pan settle. Because the camera never tilts,
      // the chart remains rectangular throughout and lands exactly on the hit grid.
      if (glide.active) {
        const now = performance.now();
        const k = Math.min(1, (now - glide.t0) / GLIDE_MS);
        const remaining = 1 - k;
        // 03 UNROLL: linear wipe, finished long before the glide lands.
        const u = Math.min(1, (now - glide.t0) / UNROLL_MS);
        chartUniforms.uUnroll.value = u;
        fogUniforms.uUnroll.value = u;
        if (u >= 1 && !tokenRoot.visible) {
          tokenRoot.visible = true;
          minis.root.visible = true;
          tokensDropT0 = now;
        }
        camera.position.set(
          camRest.x + remaining * size * 0.18,
          camRest.y,
          camRest.z + remaining * size * 0.12,
        );
        camera.zoom = 0.72 + 0.28 * k;
        camera.updateProjectionMatrix();
        if (k >= 1) {
          glide.active = false;
          camera.position.copy(camRest);
          camera.zoom = 1;
          camera.updateProjectionMatrix();
        }
      }

      // 02 SET-DOWN: tokens drop onto the finished table, then bob (01 RAISE).
      if (tokensDropT0 >= 0 && !reduced) {
        const dk = Math.min(1, (performance.now() - tokensDropT0) / SET_DOWN_MS);
        const ease = 1 - (1 - dk) * (1 - dk);
        tokenRoot.position.y = 0.02 + (1 - ease) * 0.5;
        if (dk >= 1) {
          tokenRoot.position.y = 0.02;
          tokensDropT0 = -1;
        }
      }
      // One-shot combat effects, ticked inside the same RAF.
      const nowMs = performance.now();
      if (fx.length) {
        fx = fx.filter((f) => {
          const ms = nowMs - f.t0;
          f.tick(ms);
          if (ms >= f.dur) {
            f.end();
            return false;
          }
          return true;
        });
      }

      // Tokens bob; the selected one lifts toward the light (01 RAISE). Storm
      // weather adds a phase-offset heel — the whole fleet rolls with the sea.
      const storm = chartUniforms.uStorm.value;
      // Front position in board-uv space (top-left → bottom-right), matching
      // the shader's axis = uvc.x + .32*(.5-uvc.y).
      const frontX = frontProgress * 1.8 - 0.4;
      for (const child of tokenRoot.children) {
        const phase = (child.userData['phase'] as number) ?? 0;
        const lift = child.userData['selected'] ? 0.055 : 0;

        // Move interpolation from the last visible berth, over durations.move.
        // Underway the bow heads along the route; the wake lingers after
        // arrival (a long fading V, not a vanishing streak) and a quiet ring
        // settles where she stopped.
        const mv = child.userData['moveAnim'] as
          | {
              fx: number; fz: number; tx: number; tz: number; t0: number;
              wakeMat: THREE.MeshBasicMaterial; wake: THREE.Mesh;
            }
          | undefined;
        if (mv) {
          const k = Math.min(1, (nowMs - mv.t0) / durations.move);
          const e = 1 - (1 - k) * (1 - k);
          child.position.x = mv.fx + (mv.tx - mv.fx) * e;
          child.position.z = mv.fz + (mv.tz - mv.fz) * e;
          if (k < 1) {
            child.rotation.y = Math.atan2(-(mv.tz - mv.fz), mv.tx - mv.fx);
          }
          if (k >= 1) {
            child.position.x = mv.tx;
            child.position.z = mv.tz;
            child.rotation.y = child.userData['restRot'] as number;
            child.userData['wakeFade'] = { t0: nowMs, wake: mv.wake, wakeMat: mv.wakeMat };
            // Arrival ring: one slow circle where she fetched up.
            const arrMat = new THREE.MeshBasicMaterial({
              color: palette.vellum,
              transparent: true,
              opacity: 0.35,
              side: THREE.DoubleSide,
              depthWrite: false,
            });
            const arrRing = new THREE.Mesh(ringGeo, arrMat);
            arrRing.position.set(mv.tx, 0.04, mv.tz);
            scene.add(arrRing);
            fxObjects.push(arrRing);
            fx.push({
              t0: nowMs,
              dur: 900,
              tick: (ms) => {
                const ak = Math.min(1, ms / 900);
                arrMat.opacity = 0.35 * (1 - ak);
                arrRing.scale.setScalar(0.5 + ak * 1.6);
              },
              end: () => {
                scene.remove(arrRing);
                fxObjects = fxObjects.filter((o) => o !== arrRing);
                arrMat.dispose();
              },
            });
            delete child.userData['moveAnim'];
          }
        }
        // The wake keeps breathing out after the hull arrives, then dissolves.
        const wf = child.userData['wakeFade'] as
          | { t0: number; wake: THREE.Mesh; wakeMat: THREE.MeshBasicMaterial }
          | undefined;
        if (wf) {
          const k = Math.min(1, (nowMs - wf.t0) / 1400);
          wf.wakeMat.opacity = 0.45 * (1 - k);
          if (k >= 1) {
            child.remove(wf.wake);
            wf.wakeMat.dispose();
            delete child.userData['wakeFade'];
          }
        }

        // Recoil: a quick backward nudge while the guns report. Absolute from
        // the berth, never -= per frame — drifting nudges sank ships twice.
        const rec = child.userData['recoil'] as { t0: number; bearing?: number } | undefined;
        if (rec) {
          const k = Math.max(0, Math.min(1, (nowMs - rec.t0) / durations.impact));
          const s = Math.sin(k * Math.PI) * 0.07;
          const h = rec.bearing ?? child.rotation.y;
          child.position.x = (child.userData['boardX'] as number) - (size - 1) / 2 - Math.cos(h) * s;
          child.position.z = (child.userData['boardY'] as number) - (size - 1) / 2 + Math.sin(h) * s;
          if (k >= 1) {
            child.position.x = (child.userData['boardX'] as number) - (size - 1) / 2;
            child.position.z = (child.userData['boardY'] as number) - (size - 1) / 2;
            delete child.userData['recoil'];
          }
        }

        // Sink: a modest heel and a deep plunge — the miniature stays near
        // full size (≤20% shrink); it reads as going under, not deflating.
        const sink = child.userData['sink'] as { t0: number; dur?: number; drop?: number } | undefined;
        let sinkDrop = 0;
        if (sink) {
          const k = Math.max(0, Math.min(1, (nowMs - sink.t0) / (sink.dur ?? durations.impact)));
          const bs = (child.userData['baseScale'] as number) ?? 1;
          child.scale.setScalar(bs * (1 - k * 0.2));
          child.rotation.x = k * (sink.drop ? 1.05 : 0.7);
          // Mast and canvas fold into the hull as she goes under.
          const v = child.userData['vessel'] as FleetVessel | undefined;
          if (v) v.rig.rotation.x = k * 0.95;
          sinkDrop = (sink.drop ?? 0.12) * k;
          if (k >= 1) {
            child.visible = false;
            delete child.userData['sink'];
          }
        } else if (!reduced && storm > 0.02) {
          child.rotation.x = Math.sin(t * 1.4 + phase * 0.9) * 0.05 * storm;
        } else {
          child.rotation.x = 0;
        }

        // Gust wallop as the front crosses this berth — heel + heave on top
        // of the swell, felt only by hulls free to roll (not moving,
        // recoiling or sinking), easing in and out across the ragged wall.
        const cross = (child.position.x + 0.32 * child.position.z) / size + 0.5;
        const gust =
          sweeping && !mv && !sink && !child.userData['recoil']
            ? 1 - THREE.MathUtils.smoothstep(Math.abs(frontX - cross), 0.01, 0.19)
            : 0;

        // Shared swell field: heave on y, heel on roll, a whisper of yaw —
        // never fights recoil, sink or the broadside yaw (those own rotation).
        const sw = reduced ? 0 : swell(child.position.x, child.position.z, t);
        if (!mv && !child.userData['recoil'] && !sink) {
          child.rotation.y = ((child.userData['restRot'] as number) ?? child.rotation.y) + sw * 0.02;
          child.rotation.x += sw * 0.04 * (1 + storm) + 0.16 * gust;
        }
        // Cloth and pennant breathe on the vessel's own clock; reduced
        // motion keeps the resting pose the constructor already baked in.
        if (!reduced)
          (child.userData['vessel'] as FleetVessel | undefined)?.update(
            t + phase,
            0.6 + storm * 0.8 + 0.95 * gust,
          );

        child.position.y =
          lift +
          (reduced ? 0 : Math.sin(t * 1.15 + phase) * 0.014) +
          sw * 0.02 +
          0.035 * gust -
          sinkDrop;
      }

      // Gulls wheel on the margins — outside the playable square always.
      for (const bird of gulls) {
        const u = bird.userData as { orbit: number; speed: number; phase: number; wl: THREE.Mesh; wr: THREE.Mesh };
        const a = t * u.speed + u.phase;
        bird.position.set(Math.cos(a) * u.orbit, 0.55 + Math.sin(t * 0.7 + u.phase) * 0.12, Math.sin(a) * u.orbit * 0.8);
        bird.rotation.y = -a - Math.PI / 2;
        const flap = Math.sin(t * 6 + u.phase) * 0.5;
        u.wl.rotation.z = flap;
        u.wr.rotation.z = -flap;
      }

      // The closeup owns the frame while it runs; in its last stretch the
      // perspective camera eases up and back so the cut home reads as a rise.
      if (shot) {
        const k = Math.max(0, Math.min(1, (nowMs - shot.t0) / shot.dur));
        const rise = Math.max(0, (k - 0.82) / 0.18);
        const e2 = rise * rise * (3 - 2 * rise);
        persp.position
          .copy(shot.cam0)
          .addScaledVector(shot.outDir, shot.distance * 0.25 * e2);
        persp.position.y = shot.cam0.y + shot.distance * 0.55 * e2;
        persp.lookAt(shotCenter);
      }
      if (settlement) {
        const age = nowMs - settlement.t0;
        if (
          age >= durations.damage ||
          cellsRef.current[settlement.cellIndex]?.intel !== 2
        ) {
          stopSettlement();
        } else {
          settlement.fx.tick(age);
        }
      }
      renderer.render(scene, shot ? persp : camera);
    };

    renderer.setAnimationLoop(render);

    api.current = {
      syncTerrain,
      // During a closeup the token set is frozen so the wreck isn't struck
      // mid-shot; the rebuild runs when the shot ends.
      syncShips: (list, sel) => {
        if (shot) {
          pendingShipSync = { list, sel };
          return;
        }
        buildTokens(list, sel);
      },
      playAttack,
      // The settlement beat fires only here — visible sloop on a known
      // berth, confirmed receipt in hand, board awake and unhidden.
      playSettlement: (r) => {
        if (shot || reduced || !live.current.active || document.hidden) return;
        if (document.querySelector('dialog[open]')) return;
        const half = (size - 1) / 2;
        const berthAt = (coords: string) => {
          const [cx, cy] = coords.split(',').map(Number);
          if (cx === undefined || cy === undefined) return null;
          const ship = shipsRef.current.find(
            (s) =>
              s.owner === 'me' &&
              s.kind === 'sloop' &&
              !s.dying &&
              s.x === cx &&
              s.y === cy,
          );
          const cell = cellsRef.current[cy * size + cx];
          return ship && cell && cell.intel === 2 ? { ship, cell } : null;
        };
        const onPort = berthAt(BLACKWATER_PORT);
        const onWreck = berthAt(BLACKWATER_WRECK);
        const berth = onPort ?? onWreck;
        if (!berth) return;
        const kind =
          r.denied > 0
            ? 'denied'
            : onWreck && r.salvage > 0
              ? 'salvage'
              : onPort &&
                  onPort.cell.type === 2 &&
                  onPort.cell.owner === 'me' &&
                  r.gold > r.portRate
                ? 'port'
                : null;
        if (!kind) return;
        const token = tokenById.get(berth.ship.id);
        if (!token?.visible) return;
        const built = createSettlementFx(kind, {
          x: berth.ship.x - half,
          z: berth.ship.y - half,
        });
        if (!built) return;
        stopSettlement();
        settlement = {
          t0: performance.now(),
          cellIndex: berth.ship.y * size + berth.ship.x,
          fx: built,
        };
        scene.add(built.root);
        host.dataset['settlement'] = kind;
      },
      endShot,
      setActive: (isActive: boolean) => {
        if (!isActive) {
          endShot();
          stopSettlement();
        }
        resetFront();
        renderer.setAnimationLoop(isActive ? render : null);
        renderer.domElement.style.opacity = isActive ? '1' : '0';
      },
      startGlide: () => {
        if (reduced) return;
        // Restart rolled shut with tokens struck, so the intro always plays
        // table -> unroll -> set-down in order. The DOM grid is live throughout.
        chartUniforms.uUnroll.value = 0;
        fogUniforms.uUnroll.value = 0;
        tokenRoot.visible = false;
        minis.root.visible = false;
        tokensDropT0 = -1;
        // Start wide and offset, then settle to the exact play framing. Any input
        // during the transition is already live; nothing here blocks the DOM grid.
        camera.position.set(size * 0.18, CAMERA_HEIGHT, size * 0.12);
        camera.zoom = 0.72;
        camera.updateProjectionMatrix();
        glide.t0 = performance.now();
        glide.active = true;
      },
    };

    // Seed with whatever the first render already had.
    syncTerrain(cellsRef.current, size);
    buildTokens(shipsRef.current, selectedRef.current ?? null);

    // ---- teardown
    return () => {
      renderer.setAnimationLoop(null);
      ro.disconnect();
      endShot();
      window.removeEventListener('keydown', onShotKey, true);
      document.removeEventListener('visibilitychange', onVisibility);
      gullDisposables.forEach((d) => d.dispose());
      stopSettlement();
      resetFront();
      clearFx();
      fx = [];
      clearTokens();
      minis.dispose();
      ringGeo.dispose();
      shadowGeo.dispose();
      shipShadowMat.dispose();
      wakeGeo.dispose();
      beaconFlareGeo.dispose();
      fleckGeo.dispose();

      terrainTex.dispose();
      intelTex.dispose();
      chartMat.dispose();
      fogMat.dispose();
      tableMat.dispose();
      tableGeo.dispose();
      chartGeo.dispose();
      fogGeo.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      api.current = null;
    };
    // The scene is built once per grid size. Data changes flow through api.current.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gridSize, openSea, reducedMotion]);

  // ------------------------------------------------------- prop → scene syncing
  useEffect(() => {
    api.current?.syncTerrain(cells, gridSize);
  }, [cells, gridSize]);

  useEffect(() => {
    api.current?.syncShips(shipsRef.current, selectedRef.current ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shipSignature, selectionSignature]);

  useEffect(() => {
    api.current?.setActive(active);
  }, [active, gridSize, openSea, reducedMotion]);

  useEffect(() => {
    if (glideKey !== null && glideKey !== undefined) api.current?.startGlide();
    // Glide fires on key change only; the scene reads it imperatively.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [glideKey]);

  // Skip scene: each bump of the token aborts a playing closeup.
  useEffect(() => {
    if (skipEngagement > 0) api.current?.endShot();
  }, [skipEngagement]);

  // Latest ship_attacked event → one tracer/ring/sink shot. Runs after the
  // ships sync effect so the fresh token set (including any dying wreck) is
  // in place. Replays on select/toggle are impossible: each event fires once.
  // Seeded with the event already in props so a remount/toggle can never
  // replay it — each event id fires at most once, ever.
  const playedEventRef = useRef<string | null>(lastEvent?.id ?? null);
  useEffect(() => {
    if (!lastEvent || lastEvent.type !== 'ship_attacked') return;
    if (playedEventRef.current === lastEvent.id) return;
    playedEventRef.current = lastEvent.id;
    api.current?.playAttack(lastEvent.data ?? {});
  }, [lastEvent]);

  const previousRound = useRef(receipt?.round);
  useEffect(() => {
    const prior = previousRound.current;
    previousRound.current = receipt?.round;
    if (prior === 2 && receipt?.round === 3) api.current?.playSettlement(receipt);
  }, [receipt]);

  // On the open sea the canvas abandons the sheet overscan and stretches over
  // the entire water cell, centred on the board's own anchor point.
  const hostStyle: CSSProperties = openSea
    ? {
        position: 'absolute',
        left: '50%',
        top: '50%',
        width: '100cqw',
        height: 'calc(100cqh + 2 * var(--p8-sea-bleed, 0px))',
        transform: 'translate(-50%, -50%)',
        overflow: 'visible',
        pointerEvents: 'none',
      }
    : {
        position: 'absolute',
        inset: `${-CANVAS_OVERSCAN * 100}%`,
        overflow: 'visible',
        pointerEvents: 'none',
      };

  // No GL: the DOM hit grid underneath carries the whole game, so the chart
  // layer degrades to a quiet note instead of a canvas (or a crash).
  if (webglMissing) {
    return (
      <div
        className={className}
        data-open-sea={openSea || undefined}
        style={{
          ...hostStyle,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <p
          style={{
            fontFamily: 'var(--p8-font-instrument)',
            fontSize: 'var(--p8-fs-xs)',
            letterSpacing: '0.14em',
            textTransform: 'uppercase',
            color: 'var(--p8-vellum-mute)',
          }}
        >
          Flat chart — 3D table unavailable
        </p>
      </div>
    );
  }

  return (
    <div
      ref={hostRef}
      aria-hidden="true"
      className={className}
      data-open-sea={openSea || undefined}
      style={hostStyle}
    />
  );
}
