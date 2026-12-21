'use client';

/**
 * fleetRig — the hand-modeled pirate vessel family, shared by the chart table
 * and the harbor roadstead. One lofted, vertex-coloured miniature per kind:
 * swept hull with strakes and painted gunwale, raised quarterdeck, gunport
 * row, lofted sails with seams and faction stripes, waving mast pennant.
 *
 * Conventions: +x is the bow's heading, +y is up, waterline y = 0.
 * Local hull spans x −0.33..+0.38, z ±0.145. Rig is a child group so the
 * whole sail plan can tumble on a sinking without disturbing the hull.
 *
 * Budget: one merged vertex-coloured mesh for hull+fittings, one for the
 * standing rig, one per sail (cloth mutates in place), one line batch, one
 * pennant — ≤10 draw calls per vessel. No textures, no per-frame allocation.
 */

import * as THREE from 'three';
import type { ChartShip } from './ChartStage';

/** Every hand-placed vertex in this file is a fixed 3-tuple. */
export type Point = readonly [number, number, number];

export interface FleetVessel {
  root: THREE.Group;
  /** Masts + sails + pennant — rotate this to tumble the rig on sinking. */
  rig: THREE.Group;
  /** Advance cloth/pennant motion; `seconds` is a shared clock, `wind` 0..1. */
  update: (seconds: number, wind: number) => void;
  dispose: () => void;
}

// ---------------------------------------------------------------- palette
const OXBLOOD = new THREE.Color('#2b1210');
const WALNUT_A = new THREE.Color('#4a2f1a');
const WALNUT_B = new THREE.Color('#3a2413');
const GOLD = new THREE.Color('#c9a24a');
const GOLD_DARK = new THREE.Color('#8a6a2a');
const HONEY = new THREE.Color('#c8964e');
const HONEY_DARK = new THREE.Color('#a87c3e');
const TIMBER = new THREE.Color('#3a2415');
const IVORY = new THREE.Color('#f0e6cc');
const INK = new THREE.Color('#140d08');
const PANE = new THREE.Color('#f2c46a');

// ------------------------------------------------------------- batch helper
/** Collects non-indexed position/normal/color triangles into one geometry. */
export class Batch {
  pos: number[] = [];
  col: number[] = [];
  private d = new THREE.Vector3();

  tri(p1: Point, p2: Point, p3: Point, color: THREE.Color) {
    this.pos.push(p1[0], p1[1], p1[2], p2[0], p2[1], p2[2], p3[0], p3[1], p3[2]);
    for (let i = 0; i < 3; i++) this.col.push(color.r, color.g, color.b);
  }

  /** Quad from 4 points (p1 p2 p3 p4 -> tris 123,134). */
  quad(p1: Point, p2: Point, p3: Point, p4: Point, color: THREE.Color) {
    this.tri(p1, p2, p3, color);
    this.tri(p1, p3, p4, color);
  }

  /** Axis-aligned-ish box, optionally rotated around Y at its own centre. */
  box(
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    color: THREE.Color,
    ry = 0,
  ) {
    const hw = w / 2, hh = h / 2, hd = d / 2;
    const cs = Math.cos(ry), sn = Math.sin(ry);
    const corner = (lx: number, ly: number, lz: number): Point => [
      x + lx * cs + lz * sn,
      y + ly,
      z - lx * sn + lz * cs,
    ];
    const v = [
      corner(-hw, -hh, -hd), corner(hw, -hh, -hd), corner(hw, hh, -hd), corner(-hw, hh, -hd),
      corner(-hw, -hh, hd), corner(hw, -hh, hd), corner(hw, hh, hd), corner(-hw, hh, hd),
    ] as const;
    const faces = [
      [0, 1, 2, 3], [5, 4, 7, 6], // -z +z
      [4, 0, 3, 7], [1, 5, 6, 2], // -x +x
      [7, 3, 2, 6], [0, 4, 5, 1], // +y -y
    ] as const;
    // Wound for outward-facing normals on a convex box.
    for (const f of faces) this.quad(v[f[3]]!, v[f[2]]!, v[f[1]]!, v[f[0]]!, color);
  }

  /** Slim beam between two points — a 4-sided prism, good for yards/bowsprit. */
  beam(p1: Point, p2: Point, r1: number, r2: number, color: THREE.Color) {
    this.d.set(p2[0] - p1[0], p2[1] - p1[1], p2[2] - p1[2]).normalize();
    // any perpendicular pair
    const up = Math.abs(this.d.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
    const u = new THREE.Vector3().crossVectors(this.d, up).normalize();
    const w = new THREE.Vector3().crossVectors(this.d, u).normalize();
    const ring = (p: Point, r: number): Point[] =>
      [0, 1, 2, 3].map((i): Point => {
        const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
        return [
          p[0] + (u.x * Math.cos(a) + w.x * Math.sin(a)) * r,
          p[1] + (u.y * Math.cos(a) + w.y * Math.sin(a)) * r,
          p[2] + (u.z * Math.cos(a) + w.z * Math.sin(a)) * r,
        ];
      });
    const A = ring(p1, r1), B = ring(p2, r2);
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      this.quad(A[i]!, A[j]!, B[j]!, B[i]!, color);
    }
    if (r2 > 0.0005) {
      this.tri(B[0]!, B[1]!, B[2]!, color);
      this.tri(B[0]!, B[2]!, B[3]!, color);
    }
  }

  build(): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    geo.computeVertexNormals();
    return geo;
  }
}

// ------------------------------------------------------------------- sails
interface Sail {
  mesh: THREE.Mesh;
  base: Float32Array;
  ss: Float32Array;
  tt: Float32Array;
  phase: number;
  belly: number;
}

/**
 * Billowed square sail per the agreed yard formula: raked, curved, spread
 * wing-like so it reads in overhead AND in the side closeup.
 */
function squareSailGeo(
  mastX: number,
  top: number,
  drop: number,
  beam: number,
  paint: THREE.Color,
  health: number,
  seed: number,
): { geo: THREE.BufferGeometry; ss: Float32Array; tt: Float32Array } {
  const U = 7, V = 6;
  const pos: number[] = [], col: number[] = [], ss: number[] = [], tt: number[] = [];
  const ivory = IVORY.clone().lerp(new THREE.Color('#d4462a'), health * 0.35);
  const stripe = paint.clone().lerp(IVORY, 0.16);
  const seam = ivory.clone().multiplyScalar(0.82);
  const patch = HONEY_DARK.clone().lerp(ivory, 0.4);
  for (let u = 0; u <= U; u++) {
    const t = u / U;
    for (let v = 0; v <= V; v++) {
      const s = (v / V) * 2 - 1;
      pos.push(
        mastX + 0.036 * t + 0.036 * (1 - s * s) * Math.sin(t * Math.PI * 0.84) - s * beam * 0.62,
        top - drop * t - 0.007 * (1 - s * s) + 0.014 * t * s * s,
        s * beam * (0.82 + 0.18 * t),
      );
      ss.push(s); tt.push(t);
      let c = ivory;
      // sewn seams every third span / quarter drop
      if (Math.abs(((s + 1) * 1.5) % 1) < 0.05 || Math.abs((t * 4) % 1) < 0.045) c = seam;
      // contrasting faction edging along head + foot
      if (t > 0.9 || t < 0.08 || Math.abs(s) > 0.93) c = stripe;
      // a couple of sewn repair patches
      if (t > 0.45 && t < 0.62 && s > -0.15 && s < 0.25 && (seed + u + v) % 3 === 0) c = patch;
      col.push(c.r, c.g, c.b);
    }
  }
  const idx: number[] = [];
  for (let u = 0; u < U; u++)
    for (let v = 0; v < V; v++) {
      const a = u * (V + 1) + v, b = a + V + 1;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return { geo, ss: new Float32Array(ss), tt: new Float32Array(tt) };
}

/** Triangular canted sail (sloop main, mizzen lateen, jib). */
function triSailGeo(
  p1: Point,
  p2: Point,
  p3: Point,
  paint: THREE.Color,
  health: number,
  bellyOut: number,
): { geo: THREE.BufferGeometry; ss: Float32Array; tt: Float32Array } {
  // 4x4 grid interpolating the triangle, belly out along +x
  const N = 4;
  const pos: number[] = [], col: number[] = [], ss: number[] = [], tt: number[] = [];
  const ivory = IVORY.clone().lerp(new THREE.Color('#d4462a'), health * 0.35);
  const stripe = paint.clone().lerp(IVORY, 0.35);
  const seam = ivory.clone().multiplyScalar(0.85);
  for (let u = 0; u <= N; u++) {
    const t = u / N;
    for (let v = 0; v <= N - u; v++) {
      const s = v / N;
      const w = 1 - t - s;
      // Belly out along Z so the canvas still reads from overhead.
      const belly = bellyOut * 4 * t * s * (t + s);
      pos.push(
        p1[0] * w + p2[0] * t + p3[0] * s,
        p1[1] * w + p2[1] * t + p3[1] * s,
        p1[2] * w + p2[2] * t + p3[2] * s + belly,
      );
      ss.push(s); tt.push(t);
      let c = ivory;
      if (Math.abs((t * 4) % 1) < 0.05 || Math.abs((s * 4) % 1) < 0.05) c = seam;
      if (s > 0.86 || t > 0.9) c = stripe;
      col.push(c.r, c.g, c.b);
    }
  }
  // row lengths shrink with u; rebuild index per row
  const idx: number[] = [];
  let rowStart = 0;
  for (let u = 0; u < N; u++) {
    const rowLen = N - u + 1, nextLen = N - u;
    for (let v = 0; v < nextLen; v++) {
      const a = rowStart + v, b = rowStart + rowLen + v;
      idx.push(a, b, a + 1);
      if (v < nextLen - 1) idx.push(a + 1, b, b + 1);
    }
    rowStart += rowLen;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return { geo, ss: new Float32Array(ss), tt: new Float32Array(tt) };
}

// ------------------------------------------------------------------ the rig
export function createFleetRig(
  kind: ChartShip['kind'],
  paint: THREE.Color,
  enemy: boolean,
  healthPct: number,
): FleetVessel {
  const root = new THREE.Group();
  const rig = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];
  const sails: Sail[] = [];
  const hullB = new Batch();
  const rigB = new Batch();
  const dmg = 1 - healthPct;

  // ---------- lofted hull: stations stern -> stem, flared sides, rising bow
  const big = kind === 'galleon' || kind === 'flagship';
  const stations: Array<[x: number, hw: number, top: number, keel: number]> = [
    [-0.33, 0.100, 0.150, -0.028], // transom — raised, narrow
    [-0.30, 0.128, 0.128, -0.050],
    [-0.20, 0.142, 0.112, -0.060],
    [-0.05, 0.145, 0.108, -0.065], // midship
    [0.10, 0.140, 0.110, -0.058],
    [0.22, 0.124, 0.118, -0.042],
    [0.32, 0.090, 0.134, -0.018],
    [0.38, 0.016, 0.170, -0.002], // stem — sharp, rising
  ];
  // section rows (fraction across the half-width, fraction up the depth, role)
  const ROWS: Array<[zf: number, yf: number, role: string]> = [
    [0.0, 0.0, 'keel'],
    [0.55, 0.30, 'strakeA'],
    [0.86, 0.60, 'strakeB'],
    [0.97, 0.80, 'trim1'],
    [1.0, 0.92, 'trim2'],
    [1.0, 1.0, 'gunwale'],
  ];
  const rings: Point[][] = stations.map(([x, hw, top, keel]) =>
    ROWS.map(
      ([zf, yf]): Point => [
        x,
        keel + yf * (top - keel),
        zf * hw * (big && yf > 0.9 ? 0.94 : 1),
      ],
    ),
  );
  const roleColor = (role: string, i: number): THREE.Color => {
    const plank = i % 2 ? 0.16 : 0; // alternating carved plank values
    switch (role) {
      case 'keel': return OXBLOOD;
      case 'strakeA': return WALNUT_A.clone().multiplyScalar(1 - plank);
      case 'strakeB': return WALNUT_B.clone().multiplyScalar(1 - plank * 0.6);
      case 'trim1': return GOLD_DARK;
      case 'trim2': return GOLD;
      default: return paint.clone().lerp(INK, 0.15); // saturated painted gunwale
    }
  };
  const point = (i: number, j: number, side: number): Point => {
    const [x, y, z] = rings[i]![j]!;
    return [x, y, z * side];
  };
  const last = ROWS.length - 1;
  for (let i = 0; i + 1 < stations.length; i++) {
    for (let j = 0; j < last; j++) {
      const c = roleColor(ROWS[j === last - 1 ? last : j]![2], i);
      hullB.quad(point(i, j, 1), point(i + 1, j, 1), point(i + 1, j + 1, 1), point(i, j + 1, 1), c);
      hullB.quad(point(i, j, -1), point(i, j + 1, -1), point(i + 1, j + 1, -1), point(i + 1, j, -1), c);
    }
    // fitted plank deck spanning gunwale to gunwale
    hullB.quad(point(i, last, -1), point(i, last, 1), point(i + 1, last, 1), point(i + 1, last, -1), i % 2 ? HONEY : HONEY_DARK);
  }
  // both ends capped with cross-section strips
  for (const i of [0, stations.length - 1]) {
    for (let j = 0; j + 1 < ROWS.length; j++) {
      hullB.quad(point(i, j, -1), point(i, j, 1), point(i, j + 1, 1), point(i, j + 1, -1), WALNUT_B);
    }
  }
  // thin gold rail highlights riding both gunwale edges
  for (const side of [-1, 1]) {
    for (let i = 0; i + 1 < stations.length; i++) {
      const a = point(i, last, side), b = point(i + 1, last, side);
      const inset = side * 0.011;
      hullB.quad(
        [a[0], a[1] + 0.005, a[2] - inset],
        [b[0], b[1] + 0.005, b[2] - inset],
        [b[0], b[1] + 0.005, b[2]],
        [a[0], a[1] + 0.005, a[2]],
        GOLD,
      );
    }
  }

  // ---------- quarterdeck: raised stern deck with its own trim and rail posts
  hullB.box(0.17, 0.055, 0.21, -0.245, 0.165, 0, WALNUT_B);
  hullB.box(0.175, 0.012, 0.215, -0.245, 0.196, 0, HONEY);
  hullB.box(0.175, 0.008, 0.006, -0.245, 0.19, 0.104, GOLD);
  hullB.box(0.175, 0.008, 0.006, -0.245, 0.19, -0.104, GOLD);
  // aft cabin with golden panes (bigger and finer on the heavy flags)
  const cabW = big ? 0.11 : 0.08;
  hullB.box(cabW, 0.05, 0.12, -0.25, 0.23, 0, WALNUT_A);
  hullB.box(cabW + 0.008, 0.012, 0.13, -0.25, 0.26, 0, GOLD_DARK);
  const panes = big ? 4 : 3;
  for (let p = 0; p < panes; p++) {
    const pz = (p - (panes - 1) / 2) * 0.028;
    hullB.box(0.006, 0.03, 0.02, -0.25 + cabW / 2, 0.235, pz, PANE);
  }
  for (const side of [-1, 1]) {
    for (const x of [-0.27, -0.245, -0.22])
      hullB.box(0.015, 0.021, 0.005, x, 0.234, side * 0.061, PANE);
    hullB.box(0.17, 0.012, 0.007, -0.245, 0.167, side * 0.106, paint);
    hullB.box(0.17, 0.005, 0.007, -0.245, 0.154, side * 0.106, GOLD);
  }
  // six fine plank seams cut across the honey deck
  for (let k = 0; k < 6; k++)
    hullB.box(0.004, 0.003, 0.24, -0.26 + k * 0.1, 0.112, 0, WALNUT_B);
  // rudder + stern lantern nub
  hullB.box(0.02, 0.09, 0.014, -0.345, 0.075, 0, OXBLOOD);
  hullB.box(0.014, 0.02, 0.014, -0.355, 0.17, 0, GOLD);

  // ---------- gunwale fittings: brass rail posts + gunport row + barrels
  const postXs = [-0.28, -0.1, 0.08, 0.26];
  for (const side of [-1, 1]) {
    // continuous brass side rail over the posts
    hullB.box(0.6, 0.007, 0.007, -0.01, 0.147, side * 0.132, GOLD);
    for (const px of postXs) {
      hullB.box(0.008, 0.024, 0.008, px, 0.135, side * 0.132, GOLD);
    }
    const portCount = big ? 5 : kind === 'frigate' ? 4 : 2;
    for (let p = 0; p < portCount; p++) {
      const px = -0.16 + p * (0.3 / Math.max(1, portCount - 1)) - (kind === 'sloop' ? 0.04 : 0);
      const pz = side * (0.138 + 0.02 * Math.abs(px) * 0.3);
      hullB.box(0.024, 0.02, 0.008, px, 0.062, pz, INK); // dark square port
      hullB.box(0.012, 0.012, 0.02, px, 0.062, pz * 1.06, TIMBER); // short barrel
    }
  }

  // ---------- bowsprit projecting up-forward + figurehead dab
  hullB.beam([0.34, 0.12, 0], [0.56, 0.21, 0], 0.014, 0.005, TIMBER);
  hullB.box(0.03, 0.03, 0.03, 0.36, 0.155, 0, GOLD);

  // ---------- standing rig: masts, yards, boom — merged with the rig batch
  interface Mast { x: number; top: number; r: number }
  let masts: Mast[];
  let sailPlan: Array<() => void>;
  const maxH = big ? 0.58 : kind === 'frigate' ? 0.55 : 0.44;

  const addSquare = (mastX: number, top: number, drop: number, beam: number, seed: number) => {
    const { geo, ss, tt } = squareSailGeo(mastX, top, drop, beam, paint, dmg, seed);
    const mesh = new THREE.Mesh(geo, sailMat);
    sails.push({ mesh, base: (geo.getAttribute('position').array as Float32Array).slice(), ss, tt, phase: mastX * 7 + top * 3, belly: 1 });
    rig.add(mesh);
    disposables.push(geo);
    // timber yard above the head, spread slightly wider than the canvas
    rigB.beam([mastX + 0.68 * beam, top + 0.003, -beam * 0.91], [mastX - 0.68 * beam, top + 0.003, beam * 0.91], 0.005, 0.005, TIMBER);
  };
  const addTri = (
    p1: Point, p2: Point, p3: Point,
    belly: number, phase: number,
  ) => {
    const { geo, ss, tt } = triSailGeo(p1, p2, p3, paint, dmg, belly);
    const mesh = new THREE.Mesh(geo, sailMat);
    sails.push({ mesh, base: (geo.getAttribute('position').array as Float32Array).slice(), ss, tt, phase, belly });
    rig.add(mesh);
    disposables.push(geo);
  };

  const sailMat = new THREE.MeshLambertMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
    // sunlit cloth — never a grey/black face to camera
    emissive: new THREE.Color('#796f5d'),
  });
  disposables.push(sailMat);

  if (kind === 'sloop') {
    masts = [{ x: 0.02, top: 0.44, r: 0.012 }];
    // one canted cream gaff main + a sharp lateen jib on the bowsprit
    sailPlan = [
      // one canted cream main off the gaff + a sharp jib on the bowsprit
      () => addTri([0.06, 0.435, 0], [-0.3, 0.16, 0.11], [0.1, 0.14, -0.11], 0.05, 1.3),
      () => addTri([0.5, 0.22, 0], [0.05, 0.42, 0], [0.3, 0.13, 0], 0.035, 4.1),
    ];
    // gaff boom along the canted head + lower boom
    rigB.beam([0.06, 0.435, 0], [-0.28, 0.16, 0.02], 0.008, 0.006, TIMBER);
    rigB.beam([0.1, 0.14, -0.11], [-0.3, 0.16, 0.11], 0.009, 0.007, TIMBER);
  } else if (kind === 'frigate') {
    masts = [
      { x: 0.14, top: 0.5, r: 0.013 },
      { x: -0.1, top: 0.55, r: 0.014 },
    ];
    sailPlan = [
      () => addSquare(0.14, 0.4, 0.16, 0.17, 1),
      () => addSquare(0.14, 0.51, 0.09, 0.12, 2),
      () => addSquare(-0.1, 0.42, 0.19, 0.19, 3),
      () => addSquare(-0.1, 0.545, 0.1, 0.13, 4),
      () => addTri([0.5, 0.22, 0], [0.14, 0.46, 0], [0.32, 0.14, 0], 0.035, 4.1), // jib
    ];
  } else {
    masts = [
      { x: 0.2, top: 0.5, r: 0.012 },
      { x: -0.02, top: 0.58, r: 0.014 },
      { x: -0.24, top: 0.44, r: 0.011 },
    ];
    sailPlan = [
      () => addSquare(0.2, 0.4, 0.15, 0.16, 1),
      () => addSquare(0.2, 0.5, 0.09, 0.11, 2),
      () => addSquare(-0.02, 0.44, 0.2, 0.2, 3),
      () => addSquare(-0.02, 0.565, 0.1, 0.14, 4),
      () => addTri([-0.12, 0.43, 0], [-0.34, 0.16, 0.025], [-0.04, 0.17, 0], 0.04, 2.2), // lateen mizzen
      () => addTri([0.5, 0.22, 0], [0.2, 0.46, 0], [0.34, 0.14, 0], 0.035, 4.1), // jib
    ];
  }
  sailPlan.forEach((f) => f());
  for (const m of masts) {
    rigB.beam([m.x, 0.1, 0], [m.x, m.top, 0], m.r * 1.25, m.r * 0.7, TIMBER);
  }

  // ---------- pennant: swallowtail crew colour vs enemy point, anchored aloft
  const penGeo = new THREE.BufferGeometry();
  penGeo.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(
      enemy
        ? [0, 0, -0.095, -0.29, 0, 0, 0, 0, 0.095]
        : [
            0, 0, -0.062, -0.28, 0, -0.096, -0.19, 0, 0,
            0, 0, -0.062, -0.19, 0, 0, 0, 0, 0.062,
            0, 0, 0.062, -0.19, 0, 0, -0.28, 0, 0.096,
          ],
      3,
    ),
  );
  penGeo.computeVertexNormals();
  const penMat = new THREE.MeshBasicMaterial({
    color: paint,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  const pennant = new THREE.Mesh(penGeo, penMat);
  const penMast = masts[masts.length - 1]!;
  rigB.beam([penMast.x, penMast.top - 0.006, 0], [penMast.x, penMast.top + 0.087, 0], 0.007, 0.004, TIMBER);
  pennant.rotation.x = 0.86;
  pennant.scale.z = 0.55;
  pennant.position.set(penMast.x, penMast.top + 0.052, 0);
  rig.add(pennant);
  disposables.push(penGeo, penMat);

  // ---------- standing rigging: mastheads to bow/stern and rail to rail
  const lines: number[] = [];
  const line = (a: readonly number[], b: readonly number[]) => lines.push(...a, ...b);
  for (const m of masts) {
    line([m.x, m.top * 0.97, 0], [0.55, 0.2, 0]); // to bowsprit tip
    line([m.x, m.top * 0.97, 0], [-0.33, 0.16, 0]); // to stern rail
    line([m.x, m.top * 0.9, 0], [m.x - 0.02, 0.12, 0.13]); // shroud L
    line([m.x, m.top * 0.9, 0], [m.x - 0.02, 0.12, -0.13]); // shroud R
  }
  const rigLineGeo = new THREE.BufferGeometry();
  rigLineGeo.setAttribute('position', new THREE.Float32BufferAttribute(lines, 3));
  const rigLineMat = new THREE.LineBasicMaterial({
    color: '#1e1208',
    transparent: true,
    opacity: 0.7,
  });
  rig.add(new THREE.LineSegments(rigLineGeo, rigLineMat));
  disposables.push(rigLineGeo, rigLineMat);

  // ---------- build merged meshes
  const hullMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.62,
    metalness: 0.18,
    side: THREE.DoubleSide,
    emissive: 0x241307,
  });
  const rigMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.85,
    metalness: 0.08,
    side: THREE.DoubleSide,
  });
  const hullGeo = hullB.build();
  const rigGeo = rigB.build();
  root.add(new THREE.Mesh(hullGeo, hullMat));
  rig.add(new THREE.Mesh(rigGeo, rigMat));
  disposables.push(hullGeo, hullMat, rigGeo, rigMat);

  root.add(rig);
  // cap the tallest mast at the class ceiling
  const actualMax = Math.max(...masts.map((m) => m.top));
  if (actualMax > maxH) rig.scale.y = maxH / actualMax;

  const update = (seconds: number, wind: number) => {
    const w = Math.max(0.15, wind);
    for (const s of sails) {
      const attr = s.mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
      const arr = attr.array as Float32Array;
      const base = s.base;
      for (let i = 0; i < s.ss.length; i++) {
        const svi = s.ss[i]!, tvi = s.tt[i]!;
        const belly = (1 - svi * svi) * Math.sin(Math.min(1, tvi) * Math.PI) * s.belly;
        const flut =
          Math.sin(seconds * 2.3 + s.phase + svi * 2.6 + tvi * 3.4) *
          0.024 * w * belly;
        const bellyX = 0.02 * w * belly;
        arr[i * 3] = base[i * 3]! + bellyX + flut;
        arr[i * 3 + 1] = base[i * 3 + 1]!;
        arr[i * 3 + 2] = base[i * 3 + 2]! + flut * 0.6;
      }
      attr.needsUpdate = true;
    }
    pennant.rotation.z =
      Math.sin(seconds * 3.1 + penMast.x * 5) * 0.1 * w + Math.PI * (enemy ? 0.02 : 0);
    pennant.scale.x = 1 - Math.abs(Math.sin(seconds * 2.2 + 1)) * 0.14 * w;
  };
  update(0, 0.6); // resting pose — never a dead-flat first frame

  const dispose = () => {
    disposables.forEach((d) => d.dispose());
  };

  return { root, rig, update, dispose };
}
