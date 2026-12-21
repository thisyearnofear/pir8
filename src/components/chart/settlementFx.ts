'use client';

/**
 * settlementFx — the confirmed-receipt flourishes on the Blackwater chart.
 *
 * Three short, decorative beats (one `durations.damage` window ≈ 900ms),
 * each built solely from what the receipt already proves happened at a
 * known berth:
 *
 *   port    — a blue pennant rises over the captured harbor and a golden
 *             beacon pulses once: the port paid its take.
 *   salvage — a chest lid flips open and a small cascade of coins arcs
 *             down toward the sloop sitting on the wreck.
 *   denied  — a vermilion signal pennant sags and two rings roll out:
 *             the take was intercepted, nothing lands.
 *
 * Everything is batched vertex-coloured geometry + basic materials, all
 * disposed in end(). No camera lock, no input capture, no extra reads —
 * ChartStage owns the trigger, lifetime and `data-settlement` harness flag.
 */

import * as THREE from 'three';
import { Batch } from './fleetRig';
import { durations } from '@/lib/motion';

/** The three confirmed-receipt beats; also the `data-settlement` values. */
export type SettlementKind = 'port' | 'salvage' | 'denied';

export interface SettlementFxHandle {
  root: THREE.Group;
  tick: (ms: number) => void;
  end: () => void;
}

export interface SettlementFxOpts {
  /** Berth centre in chart space (board-half offset already applied). */
  x: number;
  z: number;
}

const NAVY = new THREE.Color('#155aa8');
const VERMILION = new THREE.Color('#d4462a');
const GOLD = new THREE.Color('#e8c05a');

/** Flag sheet — swallowtail or single point — sized to read on a phone. */
function flagGeo(w: number, h: number, swallowtail: boolean): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  const tail = swallowtail ? w * 0.55 : w;
  g.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(
      [
        0, h / 2, 0, tail, h / 4, 0, 0, 0, 0,
        0, 0, 0, tail, -h / 4, 0, 0, -h / 2, 0,
        ...(swallowtail
          ? [
              0, h / 4, 0, w, h / 8, 0, 0, -h / 4, 0,
              0, -h / 4, 0, w, -h / 8, 0, 0, h / 4, 0,
            ]
          : []),
      ],
      3,
    ),
  );
  g.computeVertexNormals();
  return g;
}

export function createSettlementFx(
  kind: SettlementKind,
  { x, z }: SettlementFxOpts,
): SettlementFxHandle {
  const root = new THREE.Group();
  const disposables: { dispose: () => void }[] = [];
  const D = durations.damage;
  const ease = (k: number) => k * k * (3 - 2 * k);

  if (kind === 'port') {
    // Pennant on a thin mast rising beside the berth, gold beacon pulse at
    // the waterline. Flag is big enough to read on a phone and tilted out
    // toward the overhead camera.
    const mastGeo = new THREE.CylinderGeometry(0.008, 0.011, 0.62, 5);
    mastGeo.translate(0, 0.31, 0);
    const mastMat = new THREE.MeshStandardMaterial({ color: '#241a12', roughness: 0.9 });
    const mast = new THREE.Mesh(mastGeo, mastMat);
    mast.position.set(x - 0.3, 0, z - 0.3);
    const flagMat = new THREE.MeshBasicMaterial({
      color: NAVY,
      side: THREE.DoubleSide,
      transparent: true,
      toneMapped: false,
    });
    const flag = new THREE.Mesh(flagGeo(0.34, 0.18, true), flagMat);
    flag.position.set(x - 0.3, 0.08, z - 0.3);
    flag.rotation.x = -0.9;
    const beaconMat = new THREE.MeshBasicMaterial({
      color: GOLD,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    const beaconGeo = new THREE.RingGeometry(0.1, 0.16, 24);
    beaconGeo.rotateX(-Math.PI / 2);
    const beacon = new THREE.Mesh(beaconGeo, beaconMat);
    beacon.position.set(x, 0.03, z);
    root.add(mast, flag, beacon);
    disposables.push(mastGeo, mastMat, flag.geometry, flagMat, beaconGeo, beaconMat);

    return {
      root,
      tick: (ms) => {
        const k = Math.min(1, ms / D);
        const rise = ease(Math.min(1, k * 1.6));
        flag.position.y = 0.08 + rise * 0.5;
        flag.rotation.y = Math.sin(k * 12) * 0.12 * (1 - k);
        flagMat.opacity = k < 0.85 ? 1 : (1 - k) / 0.15;
        const bk = Math.min(1, k * 1.4);
        beaconMat.opacity = bk <= 0 || bk >= 1 ? 0 : 0.75 * (1 - bk);
        beacon.scale.setScalar(0.6 + bk * 3.0);
      },
      end: () => disposables.forEach((d) => d.dispose()),
    };
  }

  if (kind === 'salvage') {
    // A small chest at the berth edge; the lid flips open and coins arc in
    // toward the sloop. Chest is one batched walnut+gold mesh.
    const b = new Batch();
    b.box(0.19, 0.12, 0.14, 0, 0, 0, new THREE.Color('#643b20'));
    b.box(0.2, 0.028, 0.15, 0, 0.02, 0, GOLD);
    const merged = b.build();
    const chestMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7 });
    const chest = new THREE.Mesh(merged, chestMat);
    chest.position.set(x + 0.27, 0.1, z + 0.24);
    chest.rotation.y = -0.5;

    const lidGeo = new THREE.BoxGeometry(0.19, 0.03, 0.14);
    lidGeo.translate(0, 0.015, -0.07); // hinge at the back edge
    const lidMat = new THREE.MeshStandardMaterial({ color: '#3a2413', roughness: 0.8 });
    const lid = new THREE.Mesh(lidGeo, lidMat);
    lid.position.set(x + 0.27, 0.17, z + 0.24);
    lid.rotation.y = -0.5;

    const coinMat = new THREE.MeshBasicMaterial({
      color: GOLD,
      transparent: true,
      toneMapped: false,
    });
    const coinGeo = new THREE.CylinderGeometry(0.042, 0.042, 0.01, 10);
    const coins: THREE.Mesh[] = [];
    for (let i = 0; i < 5; i++) {
      const c = new THREE.Mesh(coinGeo, coinMat);
      c.userData['seed'] = i;
      coins.push(c);
      root.add(c);
    }
    root.add(chest, lid);
    disposables.push(merged, chestMat, lidGeo, lidMat, coinGeo, coinMat);

    return {
      root,
      tick: (ms) => {
        const k = Math.min(1, ms / D);
        lid.rotation.x = -Math.min(1, k * 2.4) * 1.15; // flips open early
        coinMat.opacity = k < 0.8 ? 1 : 1 - (k - 0.8) / 0.2;
        for (const c of coins) {
          const i = c.userData['seed'] as number;
          const ck = Math.max(0, Math.min(1, (ms - 160 - i * 70) / 380));
          if (ck <= 0) {
            c.position.set(x + 0.27, 0.2, z + 0.24);
            continue;
          }
          // Arc from the chest lip down toward the sloop's berth, clearing
          // the rail the whole way.
          c.position.set(
            x + 0.27 * (1 - ck) + Math.sin(i * 2.1) * 0.06 * (1 - ck),
            0.2 + Math.sin(ck * Math.PI) * (0.3 + i * 0.03) - 0.04 * ck,
            z + 0.24 * (1 - ck) + Math.cos(i * 1.7) * 0.06 * (1 - ck),
          );
          c.rotation.x = ck * 6 + i;
        }
      },
      end: () => disposables.forEach((d) => d.dispose()),
    };
  }

  // denied — a vermilion flag sagging at half-mast plus two rings rolling
  // outward: the signal says the take never arrived.
  const poleGeo = new THREE.CylinderGeometry(0.008, 0.011, 0.55, 5);
  poleGeo.translate(0, 0.275, 0);
  const poleMat = new THREE.MeshStandardMaterial({ color: '#241a12', roughness: 0.9 });
  const pole = new THREE.Mesh(poleGeo, poleMat);
  pole.position.set(x, 0, z - 0.32);
  const flagMat = new THREE.MeshBasicMaterial({
    color: VERMILION,
    side: THREE.DoubleSide,
    transparent: true,
    toneMapped: false,
  });
  const flag = new THREE.Mesh(flagGeo(0.34, 0.18, false), flagMat);
  flag.position.set(x, 0.5, z - 0.32);
  flag.rotation.x = -0.9;
  const ringGeo = new THREE.RingGeometry(0.12, 0.17, 24);
  ringGeo.rotateX(-Math.PI / 2);
  const rings = [0, 1].map(() => {
    const m = new THREE.MeshBasicMaterial({
      color: VERMILION,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      toneMapped: false,
    });
    const r = new THREE.Mesh(ringGeo, m);
    r.position.set(x, 0.03, z);
    disposables.push(m);
    return r;
  });
  root.add(pole, flag, ...rings);
  disposables.push(poleGeo, poleMat, flag.geometry, flagMat, ringGeo);

  return {
    root,
    tick: (ms) => {
      const k = Math.min(1, ms / D);
      // The flag droops as the beat lands — snapped halyard, not a hoist.
      flag.rotation.z = -ease(Math.min(1, k * 1.8)) * 0.9;
      flagMat.opacity = k < 0.85 ? 1 : (1 - k) / 0.15;
      for (const [i, ring] of rings.entries()) {
        const rk = Math.max(0, Math.min(1, (ms - i * 140) / 620));
        ring.scale.setScalar(0.45 + rk * 3.0); // ends at radius ≈ 0.6
        (ring.material as THREE.MeshBasicMaterial).opacity =
          rk <= 0 || rk >= 1 ? 0 : 0.55 * (1 - rk);
        if (rk >= 1) ring.visible = false;
      }
      if (k >= 1) flagMat.opacity = 0;
    },
    end: () => disposables.forEach((d) => d.dispose()),
  };
}
