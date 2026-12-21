'use client';

/**
 * harborWorld — the living title scene. A sunlit low-poly Caribbean
 * roadstead at golden hour: the hero frigate rides at anchor on the fleetRig
 * swell, a lighthouse village crowns the promontory behind her, and ridge
 * lines recede into peach haze. Everything is procedural vertex-coloured
 * geometry — no textures, no render targets, one canvas, one clock.
 *
 * mountHarbor keeps the same contract as the poster it replaces: the SVG
 * stays underneath (hidden via CSS once data-ready) so a GL failure simply
 * means the poster never goes away.
 */

import * as THREE from 'three';
import { createFleetRig, Batch, type FleetVessel, type Point } from '@/components/chart/fleetRig';
import { createHarborWater } from './harborWater';

export interface HarborHandle {
  setPaused: (paused: boolean) => void;
  dispose: () => void;
}

// ---- palette: unified with the poster and the chart table
const SKY_HI = new THREE.Color('#499da4');
const SKY_MID = new THREE.Color('#ffbc83');
const SKY_LO = new THREE.Color('#ffe2a7');
const SUN = new THREE.Color('#fdf0c4');
const MOSS = new THREE.Color('#5c7a3e');
const MOSS_DK = new THREE.Color('#41592c');
const ROCK = new THREE.Color('#7a6b52');
const ROCK_DK = new THREE.Color('#5d5140');
const SAND = new THREE.Color('#d9b87a');
const PLASTER = new THREE.Color('#e8d9b0');
const PLASTER_B = new THREE.Color('#d9b080');
const TERRA = new THREE.Color('#b8552f');
const LEAF = new THREE.Color('#3f7038');
const TRUNK = new THREE.Color('#6b4a2c');
const WOOD = new THREE.Color('#4a3018');
const CLOUD = new THREE.Color('#f6e7c4');
const GOLD_DARK = new THREE.Color('#8a6a2a');
const PANE = new THREE.Color('#f2c46a');

/** Deterministic jitter so the build is stable frame to frame. */
const rnd = (seed: number) => {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};

export function mountHarbor(host: HTMLElement, paused: boolean): HarborHandle | undefined {
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
  } catch {
    return undefined;
  }
  const canvas = renderer.domElement;
  canvas.className = 'harbor-world-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;';
  host.appendChild(canvas);

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(new THREE.Color('#f2d3a0'), 7, 34);
  const camera = new THREE.PerspectiveCamera(35, 1, 0.04, 180);

  // ---- light: warm golden-hour rim + sky hemisphere + soft frontal fill
  const sun = new THREE.DirectionalLight('#ffd894', 2.4);
  sun.position.set(3.4, 2.6, -2.2);
  scene.add(sun);
  const hemi = new THREE.HemisphereLight('#fff3e3', '#a1c5bb', 1.25);
  scene.add(hemi);
  const fill = new THREE.DirectionalLight('#bcd6d2', 1.1);
  fill.position.set(-2, 1.4, 3);
  scene.add(fill);

  const disposables: Array<{ dispose: () => void }> = [];
  const mat = (opts: THREE.MeshStandardMaterialParameters) => {
    const m = new THREE.MeshStandardMaterial(opts);
    disposables.push(m);
    return m;
  };
  const vcMat = mat({ vertexColors: true, roughness: 0.85, metalness: 0.05, side: THREE.DoubleSide });
  const addBatch = (b: Batch, material: THREE.Material = vcMat) => {
    const g = b.build();
    const mesh = new THREE.Mesh(g, material);
    scene.add(mesh);
    disposables.push(g);
    return mesh;
  };

  // ---- sky dome: vertex-coloured gradient + sun disk + layered clouds
  {
    const sky = new THREE.SphereGeometry(90, 40, 64);
    const p = sky.getAttribute('position');
    const cols = new Float32Array(p.count * 3);
    const c = new THREE.Color();
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i) / 90;
      // teal sky above, a narrow peach dawn band hugging the horizon
      if (y < 0.04)
        c.copy(SKY_LO).lerp(SKY_MID, Math.max(0, Math.min(1, y / 0.04)));
      else
        c.copy(SKY_MID).lerp(SKY_HI, Math.min(1, (y - 0.04) / 0.106));
      cols.set([c.r, c.g, c.b], i * 3);
    }
    sky.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    const skyMat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      side: THREE.BackSide,
      fog: false,
      depthWrite: false,
    });
    const dome = new THREE.Mesh(sky, skyMat);
    dome.renderOrder = -10;
    scene.add(dome);
    disposables.push(sky, skyMat);

    const sunGeo = new THREE.CircleGeometry(2.4, 48);
    const sunMat = new THREE.MeshBasicMaterial({ color: SUN, fog: false, depthWrite: false });
    const disk = new THREE.Mesh(sunGeo, sunMat);
    disk.position.set(-4, 3.45, -45);
    disk.lookAt(0, 0.5, 4);
    scene.add(disk);
    disposables.push(sunGeo, sunMat);

    // soft warm halo — a radial-gradient sprite wrapped around the disk
    const haloCanvas = document.createElement('canvas');
    haloCanvas.width = haloCanvas.height = 128;
    const hctx = haloCanvas.getContext('2d')!;
    const grad = hctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    grad.addColorStop(0, '#fff6bda6');
    grad.addColorStop(0.45, '#ffcc7155');
    grad.addColorStop(1, '#ffb95d00');
    hctx.fillStyle = grad;
    hctx.fillRect(0, 0, 128, 128);
    const haloTex = new THREE.CanvasTexture(haloCanvas);
    haloTex.colorSpace = THREE.SRGBColorSpace;
    const haloMat = new THREE.SpriteMaterial({
      map: haloTex,
      transparent: true,
      opacity: 0.58,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    const halo = new THREE.Sprite(haloMat);
    halo.scale.setScalar(13);
    halo.position.copy(disk.position);
    scene.add(halo);
    disposables.push(haloMat, haloTex);
  }
  // broken layered clouds — a few fat faceted blobs drifting very slowly
  const clouds: THREE.Object3D[] = [];
  {
    const cm = mat({ color: CLOUD, roughness: 1, transparent: true, opacity: 0.85 });
    const mk = (seed: number, x: number, y: number, z: number, s: number) => {
      const b = new Batch();
      for (let i = 0; i < 5; i++) {
        const bx = (rnd(seed * 7 + i) - 0.5) * 1.6 * s;
        const by = (rnd(seed * 9 + i) - 0.3) * 0.3 * s;
        const bz = (rnd(seed * 11 + i) - 0.5) * 0.5 * s;
        b.box(0.9 * s * (0.6 + rnd(seed + i) * 0.7), 0.16 * s, 0.4 * s, bx, by, bz, CLOUD);
      }
      const g = b.build();
      const mesh = new THREE.Mesh(g, cm);
      mesh.position.set(x, y, z);
      mesh.userData['drift'] = 0.02 + rnd(seed) * 0.02;
      mesh.userData['startX'] = x;
      scene.add(mesh);
      clouds.push(mesh);
      disposables.push(g);
    };
    mk(1, 4.5, 4.4, -20, 2.6);
    mk(2, -3.5, 5.1, -24, 3.4);
    mk(3, 9, 3.6, -16, 1.8);
    mk(4, -9, 4.0, -18, 2.2);
  }

  // ---- ocean
  const water = createHarborWater();
  scene.add(water.mesh);
  disposables.push(water);

  // ---- hero: the admiral frigate at anchor, bows 3/4 right
  const hero = createFleetRig('frigate', new THREE.Color('#155aa8'), false, 1);
  hero.root.rotation.y = -0.36;
  hero.root.position.set(0, 0.004, 0);
  scene.add(hero.root);
  const heroVessel: FleetVessel = hero;

  // ---- the promontory: high moss rocks, sand ledges, village, dock, light
  const IX = 0.59, IZ = -1.75; // island anchor (matches the water shader)
  {
    const b = new Batch();
    // low-poly irregular crag: two rough 7-sided rings, tapered + rotated,
    // faceted sides and a crown vertex — no cube skylines.
    const crag = (
      bx: number, by: number, bz: number, s: number, c: THREE.Color, mossy: boolean,
    ) => {
      const n = 7;
      const rot = rnd(bx * 7 + bz * 3) * Math.PI;
      const bot: Point[] = [];
      const top: Point[] = [];
      for (let i = 0; i < n; i++) {
        const a = rot + (i / n) * Math.PI * 2;
        const rb = s * (0.75 + rnd(bx * 13 + i * 7) * 0.5) * 0.42;
        const rt = rb * (0.35 + rnd(bz * 11 + i * 5) * 0.3);
        const hgt = s * (0.13 + rnd(i * 3 + bx) * 0.045);
        bot.push([bx + Math.cos(a) * rb, by, bz + Math.sin(a) * rb * 0.8]);
        top.push([bx + Math.cos(a + 0.3) * rt, by + hgt, bz + Math.sin(a + 0.3) * rt * 0.8]);
      }
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const shade = c.clone().multiplyScalar(0.82 + rnd(i * 23 + bx) * 0.35);
        b.quad(bot[i]!, top[i]!, top[j]!, bot[j]!, shade);
      }
      const capY = s * 0.16;
      const cx = bx + (rnd(bx + bz) - 0.5) * 0.1;
      const cz = bz + (rnd(bz - bx) - 0.5) * 0.1;
      const cap = mossy ? MOSS : c.clone().multiplyScalar(1.1);
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        b.tri(top[i]!, top[j]!, [cx, by + capY, cz], cap);
      }
    };
    // terraced rocky mass: stacked angular boulders rising to the light rock
    const blobs: Array<[x: number, y: number, z: number, s: number, c: THREE.Color]> = [
      [0, -0.025, 0, 1.5, ROCK_DK],
      [0.5, -0.025, -0.3, 1.15, ROCK],
      [-0.55, -0.025, -0.2, 1.0, ROCK_DK],
      [0.15, 0.16, -0.35, 0.95, ROCK],
      [0.4, 0.2, -0.5, 0.8, ROCK_DK],
      [0.05, 0.3, -0.55, 0.7, ROCK],
      [0.3, 0.38, -0.6, 0.55, ROCK_DK],
      [0.15, 0.5, -0.68, 0.42, ROCK],
      // moss caps on the shoulders
      [-0.5, 0.16, -0.18, 0.62, MOSS_DK],
      [0.45, 0.24, -0.42, 0.55, MOSS],
      [0.1, 0.42, -0.55, 0.5, MOSS],
      [0.3, 0.49, -0.66, 0.34, MOSS],
    ];
    for (const [x, y, z, s, c] of blobs) {
      crag(IX + x, y, IZ + z, s, c, c === MOSS || c === MOSS_DK);
    }
    // ochre sand foot: a broad organic ellipse lapping the waterline
    for (let j = 0; j < 22; j++) {
      const a = (2 * Math.PI * j) / 22, beta = (2 * Math.PI * (j + 1)) / 22;
      const shore = (theta: number): Point => [
        IX + 1.10 * Math.cos(theta) * (1 + 0.08 * Math.sin(theta * 5)),
        -0.018,
        IZ + 0.80 * Math.sin(theta),
      ];
      b.tri(shore(a), [IX, 0.115, IZ], shore(beta), SAND);
    }
    addBatch(b);
  }

  // winding hillside village: plaster walls, terracotta roofs, lit windows
  {
    const b = new Batch();
    const houses: Array<[x: number, y: number, z: number, w: number, c: THREE.Color]> = [
      [-0.28, 0.2, -0.1, 0.1, PLASTER],
      [-0.1, 0.24, -0.28, 0.09, PLASTER_B],
      [0.08, 0.3, -0.4, 0.1, PLASTER],
      [0.3, 0.34, -0.46, 0.08, PLASTER_B],
      [-0.02, 0.42, -0.55, 0.09, PLASTER],
      [0.22, 0.5, -0.6, 0.07, PLASTER_B],
      [-0.42, 0.14, 0.1, 0.09, PLASTER_B],
    ];
    for (const [x, y, z, w, c] of houses) {
      const hx = IX + x, hz = IZ + z;
      // a low sandy terrace fans out under each footing — nothing floats
      for (let j = 0; j < 8; j++) {
        const a = (2 * Math.PI * j) / 8, beta = (2 * Math.PI * (j + 1)) / 8;
        b.tri(
          [hx + Math.cos(a) * w * 1.5, y + 0.002, hz + Math.sin(a) * w * 1.1],
          [hx, y + 0.006, hz],
          [hx + Math.cos(beta) * w * 1.5, y + 0.002, hz + Math.sin(beta) * w * 1.1],
          SAND,
        );
      }
      const ry = rnd(x * 31 + z * 17) * 0.7 - 0.35;
      // walls sit ON the terraced slope — y is the footing, not the centre
      b.box(w, 0.055, w * 0.8, hx, y + 0.028, hz, c, ry);
      // pitched roof: four facets meeting at a single apex
      const e = w * 0.62, ey = y + 0.058, apex: Point = [hx, y + 0.1, hz];
      const corners: Point[] = [
        [hx - e, ey, hz - e],
        [hx + e, ey, hz - e],
        [hx + e, ey, hz + e],
        [hx - e, ey, hz + e],
      ];
      for (let i = 0; i < 4; i++) {
        const j = (i + 1) % 4;
        b.tri(corners[i]!, corners[j]!, apex, TERRA);
      }
      // gold-lit window on the sea face
      b.box(0.012, 0.014, 0.005, hx, y + 0.028, hz + w * 0.42, PANE);
      // chimney
      if (rnd(x * 91) > 0.4) b.box(0.014, 0.04, 0.014, hx + w * 0.3, y + 0.09, hz - w * 0.2, ROCK_DK);
    }
    addBatch(b);
  }

  // timber jetty: deck on pilings reaching toward the roadstead + crates
  {
    const b = new Batch();
    b.box(0.5, 0.016, 0.09, IX - 0.18, 0.05, IZ + 0.85, WOOD, 0.12);
    for (let i = 0; i < 4; i++) {
      b.box(0.014, 0.1, 0.014, IX - 0.36 + i * 0.12, 0.02, IZ + 0.88 + i * 0.014, WOOD);
    }
    b.box(0.05, 0.035, 0.04, IX - 0.02, 0.075, IZ + 0.83, SAND, 0.3);
    b.box(0.04, 0.03, 0.035, IX + 0.03, 0.07, IZ + 0.9, TERRA, -0.2);
    addBatch(b);
  }

  // the lighthouse: striped drum, gallery, lantern, slowly turning beam
  const beamPivot = new THREE.Group();
  {
    const b = new Batch();
    const lx = IX + 0.18, lz = IZ - 0.72, base = 0.58;
    // tapered 10-sided drum; r1 -> 0 makes a cone
    const drum = (cy: number, r0: number, r1: number, h: number, c: THREE.Color) => {
      const n = 10;
      for (let i = 0; i < n; i++) {
        const a0 = (i / n) * Math.PI * 2, a1 = ((i + 1) / n) * Math.PI * 2;
        const b0: Point = [lx + Math.cos(a0) * r0, cy, lz + Math.sin(a0) * r0];
        const b1: Point = [lx + Math.cos(a1) * r0, cy, lz + Math.sin(a1) * r0];
        const t0: Point = [lx + Math.cos(a0) * r1, cy + h, lz + Math.sin(a0) * r1];
        const t1: Point = [lx + Math.cos(a1) * r1, cy + h, lz + Math.sin(a1) * r1];
        b.quad(b0, t0, t1, b1, c);
        if (r1 > 0.001)
          b.tri(t0, t1, [lx, cy + h, lz], c);
      }
    };
    // rocky foot the tower stands on
    b.box(0.2, 0.14, 0.2, lx, base - 0.05, lz, ROCK_DK, 0.3);
    const CREAM = new THREE.Color('#f0e6d4');
    drum(base, 0.052, 0.047, 0.065, CREAM);
    drum(base + 0.065, 0.047, 0.041, 0.065, TERRA);
    drum(base + 0.13, 0.041, 0.035, 0.065, CREAM);
    // wide gallery ring, warm lantern room, conical red hat
    drum(base + 0.195, 0.062, 0.062, 0.014, GOLD_DARK);
    drum(base + 0.209, 0.027, 0.027, 0.035, PANE);
    drum(base + 0.244, 0.042, 0.001, 0.045, TERRA);
    addBatch(b);

    // gentle rotating beam — a translucent wedge, never a laser
    const beamGeo = new THREE.BufferGeometry();
    beamGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(
        [0, 0, 0, 0.9, 0.06, 0.12, 0.9, -0.02, -0.12],
        3,
      ),
    );
    beamGeo.computeVertexNormals();
    const beamMat = new THREE.MeshBasicMaterial({
      color: '#ffedb8',
      transparent: true,
      opacity: 0.16,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const beamMesh = new THREE.Mesh(beamGeo, beamMat);
    beamPivot.position.set(lx, base + 0.228, lz);
    beamPivot.add(beamMesh);
    scene.add(beamPivot);
    disposables.push(beamGeo, beamMat);
  }

  // palms: bent trunks, drooping blade leaves — clustered on the shoulders
  {
    const b = new Batch();
    const palms: Array<[x: number, y: number, z: number, lean: number, s: number]> = [
      [IX - 0.45, 0.2, IZ - 0.05, 0.5, 1],
      [IX - 0.3, 0.24, IZ + 0.18, 0.65, 0.85],
      [IX + 0.42, 0.3, IZ - 0.3, -0.4, 0.9],
      [IX + 0.4, 0.52, IZ - 0.62, 0.3, 0.7],
      [IX - 0.6, 0.05, IZ + 0.4, 0.9, 0.8],
    ];
    for (const [x, y, z, lean, s] of palms) {
      const topX = x + lean * 0.14 * s, topY = y + 0.24 * s;
      const topZ = z + lean * 0.05;
      b.beam([x, y, z], [topX, topY, topZ], 0.014 * s, 0.009 * s, TRUNK);
      for (let f = 0; f < 6; f++) {
        const a = (f / 6) * Math.PI * 2 + lean;
        const fx = Math.cos(a) * 0.15 * s, fz = Math.sin(a) * 0.15 * s;
        // a real blade: base -> widened mid -> drooping tip, two tris
        const mx = topX + fx * 0.5, mz = topZ + fz * 0.5;
        const wx = -fz * 0.19, wz = fx * 0.19;
        const tip: Point = [topX + fx, topY - 0.05 * s, topZ + fz];
        const mid1: Point = [mx + wx, topY + 0.015 * s - 0.02 * s, mz + wz];
        const mid2: Point = [mx - wx, topY + 0.015 * s - 0.02 * s, mz - wz];
        const base: Point = [topX, topY, topZ];
        const col = f % 2 ? LEAF : MOSS;
        b.tri(base, mid1, tip, col);
        b.tri(base, tip, mid2, col);
      }
    }
    addBatch(b);
  }

  // ---- secondary island, far left behind the title side
  {
    const b = new Batch();
    const sx = -4.6, sz = -4.2;
    const crag2 = (bx: number, s: number, c: THREE.Color, mossy: boolean) => {
      const n = 7;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + bx;
        const j = (i + 1) % n;
        const a2 = (j / n) * Math.PI * 2 + bx;
        const r = s * (0.7 + rnd(bx * 9 + i * 5) * 0.5);
        const r2 = s * (0.7 + rnd(bx * 9 + j * 5) * 0.5);
        const h = s * (0.16 + rnd(bx * 4 + i * 11) * 0.1);
        b.quad(
          [sx + bx + Math.cos(a) * r, 0, sz + Math.sin(a) * r * 0.7],
          [sx + bx + Math.cos(a) * r * 0.35, h, sz + Math.sin(a) * r * 0.25],
          [sx + bx + Math.cos(a2) * r2 * 0.35, h * 0.9, sz + Math.sin(a2) * r2 * 0.25],
          [sx + bx + Math.cos(a2) * r2, 0, sz + Math.sin(a2) * r2 * 0.7],
          (mossy && i % 3 === 0 ? MOSS_DK : c).clone().multiplyScalar(0.85 + rnd(i * 17 + bx) * 0.3),
        );
      }
    };
    crag2(0, 1.6, ROCK_DK, false);
    crag2(-0.4, 1.0, MOSS_DK, true);
    crag2(0.6, 0.8, MOSS, true);
    addBatch(b);
  }

  // ---- distant island chains receding into the haze
  {
    const b = new Batch();
    const haze = [new THREE.Color('#8fae9c'), new THREE.Color('#7c9d92'), new THREE.Color('#6a8b84')];
    const ridges: Array<[x: number, z: number, w: number, h: number, c: number]> = [
      [-9, -14, 7, 1.6, 0],
      [8, -18, 9, 2.0, 1],
      [-16, -24, 10, 2.6, 2],
      [2, -27, 12, 1.8, 1],
    ];
    for (const [x, z, w, h, ci] of ridges) {
      // one continuous silhouette strip, peaks breathing along the ridge
      const n = 23;
      const peak = (i: number) =>
        h * Math.sin((Math.PI * i) / n) *
        (0.42 + 0.19 * Math.sin(i * 0.58 + ci) + 0.23 * rnd(i * 17 + z));
      for (let i = 0; i < n; i++) {
        const fx0 = x - w / 2 + (i / n) * w, fx1 = x - w / 2 + ((i + 1) / n) * w;
        b.quad(
          [fx0, -0.15, z],
          [fx1, -0.15, z],
          [fx1, peak(i + 1), z],
          [fx0, peak(i), z],
          haze[ci]!,
        );
      }
    }
    addBatch(b);
  }

  // ---- gull flock gliding in loose formation
  const gulls: THREE.Object3D[] = [];
  {
    const gm = mat({ color: '#2c3e42', roughness: 1, side: THREE.DoubleSide });
    const wg = new THREE.BufferGeometry();
    wg.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(
        [0, 0, 0, 0.055, 0.028, 0.008, 0.047, 0.018, -0.009,
         0.055, 0.028, 0.008, 0.104, 0.012, 0, 0.047, 0.018, -0.009],
        3,
      ),
    );
    wg.computeVertexNormals();
    for (let i = 0; i < 5; i++) {
      const bird = new THREE.Group();
      const l = new THREE.Mesh(wg, gm), r = new THREE.Mesh(wg, gm);
      r.scale.x = -1;
      bird.add(l, r);
      bird.scale.setScalar(0.63);
      bird.userData = { l, r, phase: i * 1.9, orbit: 1.6 + i * 0.5, speed: 0.05 + i * 0.011 };
      scene.add(bird);
      gulls.push(bird);
    }
    disposables.push(wg);
  }

  // ---- a distant fishing sloop crossing the far water, small wake behind
  const far = createFleetRig('sloop', new THREE.Color('#075ba8'), false, 1);
  far.root.scale.setScalar(0.55);
  scene.add(far.root);
  let wakeMat: THREE.MeshBasicMaterial;
  {
    const g = new THREE.BufferGeometry();
    g.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(
        [-0.18, 0.012, 0, -0.55, 0.012, 0.12, -0.55, 0.012, 0.08,
         -0.18, 0.012, 0, -0.55, 0.012, -0.08, -0.55, 0.012, -0.12],
        3,
      ),
    );
    wakeMat = new THREE.MeshBasicMaterial({
      color: '#e8dfc8',
      transparent: true,
      opacity: 0.35,
      depthWrite: false,
    });
    const wake = new THREE.Mesh(g, wakeMat);
    far.root.add(wake);
    disposables.push(g, wakeMat);
  }

  disposables.push(heroVessel, far);

  // ---- camera frame: hero at (.66,.56) landscape / (.50,.485) portrait
  const look = new THREE.Vector3(0, 0.21, 0);
  let dist = 2.15;
  let baseAz = 0;
  // layout(): resize-only work — backing store, DPR, aspect, view offset.
  // Reads layout exactly once per resize, never inside the frame loop.
  const layout = () => {
    const w = host.clientWidth || 1;
    const h = host.clientHeight || 1;
    const aspect = w / h;
    const portrait = aspect < 1;
    camera.aspect = aspect;
    dist = Math.max(2.15, 1.96 / aspect);
    camera.setViewOffset(
      w,
      h,
      -(portrait ? 0 : 0.16) * w,
      -(portrait ? -0.015 : 0.06) * h,
      w,
      h,
    );
    camera.updateProjectionMatrix();
    const dpr = Math.min(
      window.devicePixelRatio || 1,
      1.5,
      Math.sqrt(1850000 / (w * h)),
    );
    renderer.setPixelRatio(dpr);
    renderer.setSize(w, h, false);
  };
  // pose(): cheap camera drift only — reuses the cached distance.
  const pose = () => {
    const elev = (11 * Math.PI) / 180;
    camera.position.set(
      look.x + Math.sin(baseAz) * dist * Math.cos(elev),
      look.y + Math.sin(elev) * dist,
      look.z + Math.cos(baseAz) * dist * Math.cos(elev),
    );
    camera.lookAt(look);
  };

  // ---- loop: one pending rAF at a time, 30fps, no clock jumps on resume
  let raf = 0;
  let isPaused = paused;
  let alive = true;
  let last: number | null = null;
  let elapsed = 0;
  let lost = false;
  const STEP = 1000 / 30;

  const draw = (t: number) => {
    // slow parallax breath — never an endless spin
    baseAz = Math.sin(t * ((Math.PI * 2) / 36)) * 0.065;
    pose();
    water.update(t);
    heroVessel.update(t, 0.7);
    heroVessel.root.position.y = 0.004 + Math.sin(t * 0.55) * 0.012 + Math.sin(t * 0.42 + 1) * 0.008;
    heroVessel.root.rotation.x = Math.sin(t * 0.6) * 0.03;
    heroVessel.root.rotation.z = Math.sin(t * 0.42) * 0.02;
    far.update(t, 0.5);
    far.root.position.set(1.3 - ((t * 0.025 + 0.30) % 1) * 9, 0.01, -5.6);
    far.root.rotation.y = Math.PI + Math.sin(t * 0.05) * 0.1;
    wakeMat.opacity = 0.25 + Math.sin(t * 1.2) * 0.1;
    for (const c of clouds)
      c.position.x =
        (c.userData['startX'] as number) +
        Math.sin(t * (c.userData['drift'] as number) * 6) * 1.4;
    for (const g of gulls) {
      const u = g.userData as { l: THREE.Mesh; r: THREE.Mesh; phase: number; orbit: number; speed: number };
      const a = t * u.speed + u.phase;
      g.position.set(
        Math.cos(a) * u.orbit - 0.4,
        0.75 + Math.sin(t * 0.5 + u.phase) * 0.14,
        Math.sin(a) * u.orbit * 0.55 - 1.4,
      );
      g.rotation.y = Math.sin(a) * 0.38;
      const flap = Math.sin(t * 5.5 + u.phase) * 0.45;
      u.l.rotation.z = flap;
      u.r.rotation.z = flap; // mirrored scale.x, same-sign reads as a flap
    }
    beamPivot.rotation.y = Math.sin(t * 0.57) * 0.9;
    renderer.render(scene, camera);
    // data-ready only after a real, nonzero-viewport frame actually drew.
    if (!host.dataset['ready'] && canvas.width > 1 && canvas.height > 1)
      host.dataset['ready'] = 'true';
  };

  // The ONLY place a frame is queued — one pending callback, ever.
  const schedule = () => {
    if (!raf && alive && !lost && !isPaused && !document.hidden)
      raf = requestAnimationFrame(tick);
  };
  const tick = (tms: number) => {
    raf = 0;
    if (!alive || lost) return;
    if (document.hidden || isPaused) {
      last = null;
      return;
    }
    if (last === null) last = tms; // resume without a clock jump
    if (tms - last < STEP) {
      schedule();
      return;
    }
    elapsed += Math.min(0.1, (tms - last) / 1000);
    last = tms;
    draw(elapsed);
    schedule();
  };
  // A single quiet frame — resize, pause entry, first paint. Never schedules.
  const still = () => {
    if (!alive || lost || document.hidden) return;
    last = null;
    draw(elapsed);
  };

  const ro = new ResizeObserver(() => {
    layout();
    if (isPaused) still();
  });
  ro.observe(host);

  const onVis = () => {
    if (document.hidden) {
      last = null;
      if (raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
    } else {
      schedule();
    }
  };
  const onContextLost = (e: Event) => {
    e.preventDefault();
    lost = true;
    last = null;
    if (raf) {
      cancelAnimationFrame(raf);
      raf = 0;
    }
    delete host.dataset['ready'];
  };
  const onContextRestored = () => {
    lost = false;
    last = null;
    draw(elapsed);
    schedule();
  };
  document.addEventListener('visibilitychange', onVis);
  canvas.addEventListener('webglcontextlost', onContextLost);
  canvas.addEventListener('webglcontextrestored', onContextRestored);

  layout();
  if (isPaused) still();
  else schedule();

  return {
    setPaused: (p: boolean) => {
      if (isPaused === p) return;
      isPaused = p;
      if (p) {
        if (raf) {
          cancelAnimationFrame(raf);
          raf = 0;
        }
        still(); // one quiet frame: clean resting state
      } else {
        schedule();
      }
    },
    dispose: () => {
      alive = false;
      if (raf) cancelAnimationFrame(raf);
      document.removeEventListener('visibilitychange', onVis);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', onContextRestored);
      ro.disconnect();
      delete host.dataset['ready'];
      disposables.forEach((d) => d.dispose());
      renderer.dispose();
      canvas.remove();
    },
  };
}
