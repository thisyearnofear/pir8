'use client';

/**
 * chartMiniatures — procedural top-down relief for the 3D chart.
 *
 * InstancedMesh batches (one draw call per part) build recognizable
 * miniatures inside surveyed cells only (intel === 2): ochre shallows and
 * palm-topped facets for islands, quays + red-roofed warehouses and a warm
 * beacon for harbors, broken ribs + amber cargo for wrecks. Deterministic
 * per-coordinate variation — same chart, same picture, every session.
 *
 * No textures, no shaders, no hidden-cell leakage: signature covers only
 * (type, intel, owner), so hidden cells contribute nothing.
 */

import * as THREE from 'three';
import type { ChartCell, ChartOwner } from './ChartStage';

const ISLAND = 1;
const PORT = 2;
const TREASURE = 3;

/** Deterministic per-cell variation in [0,1). */
function cellRand(index: number, salt: number): number {
  const h = Math.sin(index * 127.1 + salt * 311.7) * 43758.5453;
  return h - Math.floor(h);
}

interface Part {
  geo: THREE.BufferGeometry;
  mat: THREE.Material;
  /** how many instances each matching cell contributes */
  perCell: number;
  /** place instance `k` (0..perCell-1) of cell `index` at board pos (px,pz) */
  place: (
    m: THREE.Matrix4,
    index: number,
    k: number,
    px: number,
    pz: number,
    owner: ChartOwner,
  ) => void;
}

const tmpPos = new THREE.Vector3();
const tmpQuat = new THREE.Quaternion();
const tmpScale = new THREE.Vector3();
const tmpEuler = new THREE.Euler();

function compose(
  m: THREE.Matrix4,
  x: number,
  y: number,
  z: number,
  ry: number,
  sx = 1,
  sy = 1,
  sz = 1,
  rx = 0,
  rz = 0,
) {
  tmpPos.set(x, y, z);
  tmpEuler.set(rx, ry, rz);
  tmpQuat.setFromEuler(tmpEuler);
  tmpScale.set(sx, sy, sz);
  m.compose(tmpPos, tmpQuat, tmpScale);
}

export function createChartMiniatures(size: number): {
  root: THREE.Group;
  sync: (cells: ChartCell[]) => void;
  dispose: () => void;
} {
  const root = new THREE.Group();
  root.position.y = 0.015; // chart relief sits between the sheet and tokens

  // ---- palette (matches ChartStage working-space colors)
  const colSand = new THREE.Color('#d9b878');
  const colShallow = new THREE.Color('#4f9694'); // coastal water, not donut brown
  const colMoss = new THREE.Color('#5d7a3a');
  const colPalm = new THREE.Color('#3e5c2e');
  const colStone = new THREE.Color('#8b8578');
  const colTimber = new THREE.Color('#6b4a2f');
  const colRoof = new THREE.Color('#b04a2e'); // terracotta
  const colRib = new THREE.Color('#4a3323');
  const colAmber = new THREE.Color('#f0b24a');

  // ---- shared geometry

  /** Push a cylinder's rim into an irregular shoreline: fixed 3- and 5-lobed
   * terms by rim angle, identical on every row of the height so the wall stays
   * vertical. Deterministic — the same deformed mesh serves every cell. */
  const deformCoast = (geo: THREE.CylinderGeometry, phase: number) => {
    const pos = geo.getAttribute('position') as THREE.BufferAttribute;
    for (let v = 0; v < pos.count; v++) {
      const x = pos.getX(v);
      const z = pos.getZ(v);
      const r = Math.hypot(x, z);
      if (r < 1e-4) continue;
      const th = Math.atan2(z, x);
      const k = 1 + 0.16 * Math.sin(3 * th + phase) + 0.09 * Math.sin(5 * th + phase * 0.4);
      pos.setX(v, x * k);
      pos.setZ(v, z * k);
    }
    geo.computeVertexNormals();
    return geo;
  };

  const shallowGeo = deformCoast(new THREE.CylinderGeometry(0.48, 0.5, 0.015, 24), 0.4);
  const spitGeo = deformCoast(new THREE.CylinderGeometry(0.3, 0.34, 0.035, 20), 1.7);
  const facetGeo = new THREE.IcosahedronGeometry(0.24, 0);
  facetGeo.scale(1, 0.55, 1);
  const stoneGeo = new THREE.IcosahedronGeometry(0.055, 0);
  stoneGeo.scale(1, 0.6, 1);

  /** Radial palm canopy, seen from above: six folded pointed fronds — center,
   * two lateral mid-lobes, a raised ridge and a drooping tip per blade. One
   * shared indexed geometry; instancing gives each island a different hand. */
  const buildPalmCanopy = () => {
    const pos: number[] = [0, 0.01, 0];
    const idx: number[] = [];
    const R = 0.125;
    for (let l = 0; l < 6; l++) {
      const a = (l / 6) * Math.PI * 2;
      const spread = 0.42;
      const base = pos.length / 3;
      pos.push(Math.cos(a - spread) * R * 0.5, 0.012, Math.sin(a - spread) * R * 0.5);
      pos.push(Math.cos(a + spread) * R * 0.5, 0.012, Math.sin(a + spread) * R * 0.5);
      pos.push(Math.cos(a) * R * 0.6, 0.05, Math.sin(a) * R * 0.6); // raised ridge
      pos.push(Math.cos(a) * R, -0.008, Math.sin(a) * R);           // pointed tip
      idx.push(
        0, base, base + 2,
        0, base + 2, base + 1,
        base, base + 3, base + 2,
        base + 1, base + 2, base + 3,
      );
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    return geo;
  };
  const palmGeo = buildPalmCanopy();
  const palmShadowGeo = new THREE.CircleGeometry(0.12, 10);
  palmShadowGeo.rotateX(-Math.PI / 2);
  const quayGeo = new THREE.BoxGeometry(0.66, 0.05, 0.12);
  const wareGeo = new THREE.BoxGeometry(0.18, 0.09, 0.14);
  const roofGeo = new THREE.CylinderGeometry(0.09, 0.09, 0.2, 3);
  roofGeo.rotateZ(Math.PI / 2); // triangular prism lying along x = gable roof
  const pierCrossGeo = new THREE.BoxGeometry(0.1, 0.04, 0.26);
  const beaconGeo = new THREE.CylinderGeometry(0.03, 0.05, 0.2, 6);
  const beaconLampGeo = new THREE.SphereGeometry(0.055, 8, 6);
  const ribGeo = new THREE.TorusGeometry(0.16, 0.018, 5, 9, Math.PI * 0.85);
  const cargoGeo = new THREE.BoxGeometry(0.11, 0.07, 0.11);
  const glintGeo = new THREE.SphereGeometry(0.03, 6, 5);

  // ---- shared materials
  const shallowMat = new THREE.MeshStandardMaterial({
    color: colShallow,
    roughness: 0.9,
    transparent: true,
    opacity: 0.28,
    depthWrite: false,
  });
  const spitMat = new THREE.MeshStandardMaterial({ color: colSand, roughness: 0.95 });
  const mossMat = new THREE.MeshStandardMaterial({ color: colMoss, roughness: 0.9 });
  const palmMat = new THREE.MeshStandardMaterial({
    color: colPalm,
    roughness: 0.85,
    side: THREE.DoubleSide,
  });
  const palmDarkMat = new THREE.MeshStandardMaterial({
    color: colPalm.clone().multiplyScalar(0.7),
    roughness: 0.85,
    side: THREE.DoubleSide,
  });
  const palmShadowMat = new THREE.MeshBasicMaterial({
    color: '#12323a',
    transparent: true,
    opacity: 0.3,
    depthWrite: false,
  });
  const stoneMat = new THREE.MeshStandardMaterial({ color: colStone, roughness: 0.85 });
  const timberMat = new THREE.MeshStandardMaterial({ color: colTimber, roughness: 0.8 });
  const creamMat = new THREE.MeshStandardMaterial({ color: '#e6d9b8', roughness: 0.85 });
  const roofMat = new THREE.MeshStandardMaterial({ color: colRoof, roughness: 0.7 });
  const ribMat = new THREE.MeshStandardMaterial({ color: colRib, roughness: 0.9 });
  const amberMat = new THREE.MeshStandardMaterial({
    color: colAmber,
    emissive: colAmber,
    emissiveIntensity: 0.5,
    roughness: 0.4,
  });
  const glintMat = new THREE.MeshStandardMaterial({
    color: '#ffe9b0',
    emissive: colAmber,
    emissiveIntensity: 0.9,
    roughness: 0.3,
  });
  const beaconMat = new THREE.MeshStandardMaterial({ color: colStone, roughness: 0.8 });

  const islandParts: Part[] = [
    {
      // coastal-water shallows ellipse under the whole cell
      geo: shallowGeo,
      mat: shallowMat,
      perCell: 1,
      place: (m, i, _k, px, pz) =>
        compose(m, px, 0.004, pz, cellRand(i, 1) * Math.PI, 0.89, 1, 0.64 + cellRand(i, 6) * 0.2),
    },
    {
      // asymmetric sand spit, rotated + squashed per coordinate — bigger and
      // more lopsided than a tile blob so the shore reads sculpted
      geo: spitGeo,
      mat: spitMat,
      perCell: 1,
      place: (m, i, _k, px, pz) =>
        compose(
          m,
          px + (cellRand(i, 11) - 0.5) * 0.08,
          0.02,
          pz + (cellRand(i, 12) - 0.5) * 0.08,
          cellRand(i, 2) * Math.PI * 2,
          1.05 + cellRand(i, 13) * 0.3,
          1,
          0.55 + cellRand(i, 3) * 0.4,
        ),
    },
    {
      // mossy raised facet, off-centre, taller per coordinate
      geo: facetGeo,
      mat: mossMat,
      perCell: 1,
      place: (m, i, _k, px, pz) =>
        compose(
          m,
          px + (cellRand(i, 4) - 0.5) * 0.14,
          0.065,
          pz + (cellRand(i, 5) - 0.5) * 0.14,
          cellRand(i, 6) * Math.PI * 2,
          1,
          0.9 + cellRand(i, 14) * 0.6,
          1,
        ),
    },
    {
      // offset contact shadows under the canopy crowns
      geo: palmShadowGeo,
      mat: palmShadowMat,
      perCell: 3,
      place: (m, i, k, px, pz) => {
        const a = cellRand(i, 7 + k) * Math.PI * 2;
        const r = 0.09 + cellRand(i, 10 + k) * 0.06;
        const gone = k === 2 && cellRand(i, 15) < 0.35;
        compose(
          m,
          px + Math.cos(a) * r + 0.02,
          0.156,
          pz + Math.sin(a) * r + 0.02,
          0,
          gone ? 0 : 0.8 + cellRand(i, 16 + k) * 0.4,
          1,
          1,
        );
      },
    },
    {
      // palm crowns — six-blade radial canopies, 2–3 per island
      geo: palmGeo,
      mat: palmMat,
      perCell: 3,
      place: (m, i, k, px, pz) => {
        const a = cellRand(i, 7 + k) * Math.PI * 2;
        const r = 0.09 + cellRand(i, 10 + k) * 0.06;
        const gone = k === 2 && cellRand(i, 15) < 0.35;
        const s = 0.8 + cellRand(i, 16 + k) * 0.4;
        compose(
          m,
          px + Math.cos(a) * r,
          0.21 + s * 0.02,
          pz + Math.sin(a) * r,
          a + cellRand(i, 20 + k),
          gone ? 0 : s,
          gone ? 0 : s,
          gone ? 0 : s,
        );
      },
    },
    {
      // a darker crown in the cluster for shade variety
      geo: palmGeo,
      mat: palmDarkMat,
      perCell: 1,
      place: (m, i, _k, px, pz) => {
        const a = cellRand(i, 24) * Math.PI * 2;
        const r = 0.05 + cellRand(i, 25) * 0.05;
        compose(
          m,
          px + Math.cos(a) * r,
          0.2,
          pz + Math.sin(a) * r,
          a * 1.7,
          0.7 + cellRand(i, 26) * 0.2,
          0.7 + cellRand(i, 26) * 0.2,
          0.7 + cellRand(i, 26) * 0.2,
        );
      },
    },
    {
      // satellite carved stones beside the beach line
      geo: stoneGeo,
      mat: stoneMat,
      perCell: 2,
      place: (m, i, k, px, pz) => {
        const a = cellRand(i, 30 + k) * Math.PI * 2;
        const r = 0.3 + cellRand(i, 32 + k) * 0.12;
        compose(
          m,
          px + Math.cos(a) * r,
          0.018,
          pz + Math.sin(a) * r,
          cellRand(i, 34 + k) * Math.PI,
          0.8 + cellRand(i, 36 + k) * 0.7,
          0.8 + cellRand(i, 38 + k) * 0.5,
          0.8 + cellRand(i, 40 + k) * 0.7,
        );
      },
    },
  ];

  // Wharf cluster: each building gets a wall + roof placed with the same
  // salts, so the ridge always sits on its own walls.
  const building = (i: number, k: number) => {
    // Fixed berth per index so the cluster never overlaps itself.
    const x = k === 0 ? -0.135 : k === 1 ? 0.075 : 0.015;
    const z = k === 2 ? 0.13 : -0.075;
    const ry = (cellRand(i, 4 + k * 3) - 0.5) * 0.32;
    const s = k === 0 ? 1.04 : k === 1 ? 0.83 : 0.75;
    return { x, z, ry, s };
  };

  const portParts: Part[] = [
    {
      // sand footing the wharf stands on
      geo: spitGeo,
      mat: spitMat,
      perCell: 1,
      place: (m, i, _k, px, pz) =>
        compose(m, px - 0.05, 0.015, pz, cellRand(i, 6) * Math.PI, 0.8, 1, 0.6),
    },
    {
      // timber pier running out along one edge of the cell
      geo: quayGeo,
      mat: timberMat,
      perCell: 1,
      place: (m, i, _k, px, pz) => {
        const a = Math.floor(cellRand(i, 1) * 4) * (Math.PI / 2);
        compose(
          m,
          px + Math.cos(a) * 0.32,
          0.03,
          pz + Math.sin(a) * 0.32,
          // run along the coastline, not out across the tile
          Math.PI / 2 - a,
          0.8,
          1,
          0.6,
        );
      },
    },
    {
      // pier head crosspiece — held inside the cell
      geo: pierCrossGeo,
      mat: timberMat,
      perCell: 1,
      place: (m, i, _k, px, pz) => {
        const a = Math.floor(cellRand(i, 1) * 4) * (Math.PI / 2);
        compose(
          m,
          px + Math.cos(a) * 0.344,
          0.032,
          pz + Math.sin(a) * 0.344,
          Math.PI / 2 - a,
          1,
          1,
          0.82,
        );
      },
    },
    {
      // cream wharf walls, two or three at distinct scale
      geo: wareGeo,
      mat: creamMat,
      perCell: 3,
      place: (m, i, k, px, pz) => {
        const b = building(i, k);
        const gone = k === 2 && cellRand(i, 17) < 0.3;
        compose(
          m,
          px + b.x,
          gone ? 0 : 0.03 + 0.045 * b.s,
          pz + b.z,
          b.ry,
          gone ? 0 : b.s,
          gone ? 0 : b.s,
          gone ? 0 : b.s,
        );
      },
    },
    {
      // terracotta ridged gable roofs riding the same placement
      geo: roofGeo,
      mat: roofMat,
      perCell: 3,
      place: (m, i, k, px, pz) => {
        const b = building(i, k);
        const gone = k === 2 && cellRand(i, 17) < 0.3;
        compose(
          m,
          px + b.x,
          gone ? 0 : 0.03 + 0.1 * b.s,
          pz + b.z,
          b.ry,
          gone ? 0 : b.s,
          gone ? 0 : b.s * 0.8,
          gone ? 0 : b.s,
        );
      },
    },
    {
      // enlarged beacon on the pier head
      geo: beaconGeo,
      mat: beaconMat,
      perCell: 1,
      place: (m, i, _k, px, pz) => {
        const a = Math.floor(cellRand(i, 1) * 4) * (Math.PI / 2);
        compose(m, px + Math.cos(a) * 0.417, 0.1, pz + Math.sin(a) * 0.417, 0);
      },
    },
    {
      geo: beaconLampGeo,
      mat: amberMat,
      perCell: 1,
      place: (m, i, _k, px, pz) => {
        const a = Math.floor(cellRand(i, 1) * 4) * (Math.PI / 2);
        compose(m, px + Math.cos(a) * 0.417, 0.22, pz + Math.sin(a) * 0.417, 0);
      },
    },
  ];

  const wreckParts: Part[] = [
    {
      // two broken hull ribs arcing out of the water
      geo: ribGeo,
      mat: ribMat,
      perCell: 2,
      place: (m, i, k, px, pz) =>
        compose(
          m,
          px + (k - 0.5) * 0.14,
          0.02,
          pz + (cellRand(i, 2 + k) - 0.5) * 0.12,
          cellRand(i, 4 + k) * Math.PI,
          1,
          1,
          1,
          0.25 + cellRand(i, 6 + k) * 0.4,
        ),
    },
    {
      // spilled amber cargo, still glinting — floating low in the wash
      geo: cargoGeo,
      mat: amberMat,
      perCell: 2,
      place: (m, i, k, px, pz) =>
        compose(
          m,
          px + (cellRand(i, 8 + k) - 0.5) * 0.26,
          0.018,
          pz + (cellRand(i, 10 + k) - 0.5) * 0.26,
          cellRand(i, 12 + k) * Math.PI,
          0.8,
          0.6,
          0.8,
        ),
    },
    {
      // bright glints winking off the floating cargo
      geo: glintGeo,
      mat: glintMat,
      perCell: 3,
      place: (m, i, k, px, pz) =>
        compose(
          m,
          px + (cellRand(i, 14 + k) - 0.5) * 0.3,
          0.04,
          pz + (cellRand(i, 16 + k) - 0.5) * 0.3,
          0,
          0.8 + cellRand(i, 18 + k) * 0.6,
          0.8 + cellRand(i, 18 + k) * 0.6,
          0.8 + cellRand(i, 18 + k) * 0.6,
        ),
    },
  ];

  const kindParts: Record<number, Part[]> = {
    [ISLAND]: islandParts,
    [PORT]: portParts,
    [TREASURE]: wreckParts,
  };

  const allGeos = [
    shallowGeo, spitGeo, facetGeo, stoneGeo, palmGeo, palmShadowGeo, quayGeo,
    wareGeo, roofGeo, pierCrossGeo, beaconGeo, beaconLampGeo, ribGeo, cargoGeo,
    glintGeo,
  ];
  const allMats = [
    shallowMat, spitMat, mossMat, palmMat, palmDarkMat, palmShadowMat, stoneMat,
    timberMat, creamMat, roofMat, ribMat, amberMat, glintMat, beaconMat,
  ];

  let signature = '';
  let meshes: THREE.InstancedMesh[] = [];
  const tmpMatrix = new THREE.Matrix4();

  const sync = (cells: ChartCell[]) => {
    // Only surveyed (intel 2) cells produce relief; the signature covers the
    // visible state so hidden->current rescans rebuild, plain ticks don't.
    const sig = cells
      .map((c) => (c.intel === 2 ? `${c.type}${c.owner}` : '.'))
      .join('');
    if (sig === signature) return;
    signature = sig;

    meshes.forEach((mm) => {
      root.remove(mm);
      mm.dispose();
    });
    meshes = [];

    const half = (size - 1) / 2;
    for (const kind of [ISLAND, PORT, TREASURE]) {
      const indices: number[] = [];
      for (let i = 0; i < cells.length; i++) {
        const c = cells[i];
        if (c && c.intel === 2 && c.type === kind) indices.push(i);
      }
      if (!indices.length) continue;
      for (const part of kindParts[kind] ?? []) {
        const inst = new THREE.InstancedMesh(
          part.geo,
          part.mat,
          indices.length * part.perCell,
        );
        let n = 0;
        for (const i of indices) {
          const px = (i % size) - half;
          const pz = Math.floor(i / size) - half;
          for (let k = 0; k < part.perCell; k++) {
            part.place(tmpMatrix, i, k, px, pz, cells[i]!.owner);
            inst.setMatrixAt(n++, tmpMatrix);
          }
        }
        inst.instanceMatrix.needsUpdate = true;
        root.add(inst);
        meshes.push(inst);
      }
    }
  };

  const dispose = () => {
    meshes.forEach((m) => m.dispose());
    meshes = [];
    allGeos.forEach((g) => g.dispose());
    allMats.forEach((m) => m.dispose());
    signature = '';
  };

  return { root, sync, dispose };
}
