'use client';

/**
 * harborWater — the roadstead sea. One plane, one small shader: rippling
 * reflected sky, broken sun glints, long crossing swells, a shallow caustic
 * trace around the island shelf, lively surf tufts at the shoreline ring,
 * and a broken dark reflection under the hero berth (uniform anchor point).
 */

import * as THREE from 'three';

const vertex = /* glsl */ `
  varying vec2 vP;
  varying float vSwell;
  uniform float uT;
  // two long crossing swells — same field the hulls ride on CPU side
  float swell(vec2 p, float t) {
    return sin(p.x * 0.9 + t * 0.55) * 0.6 + sin(p.y * 0.7 - t * 0.45) * 0.4;
  }
  void main() {
    // world-space coords — the plane is rotated -90° and shifted -6 in z,
    // so local xy would put every feature SIX units off.
    vP = (modelMatrix * vec4(position, 1.0)).xz;
    vec3 p = position;
    float s = swell(vP, uT);
    p.z += s * 0.014;
    vSwell = s;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  }
`;

const fragment = /* glsl */ `
  precision highp float;
  varying vec2 vP;
  varying float vSwell;
  uniform float uT;
  uniform vec2 uShip;   // hero berth for the broken reflection
  uniform vec2 uIsland; // shallow caustic + surf ring centre
  uniform vec3 uDeep;
  uniform vec3 uShallow;
  uniform vec3 uSky;
  uniform vec3 uSun;

  float h21(vec2 p) {
    p = fract(p * vec2(123.34, 345.45));
    p += dot(p, p + 34.345);
    return fract(p.x * p.y);
  }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(h21(i), h21(i + vec2(1, 0)), f.x),
      mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x),
      f.y
    );
  }

  void main() {
    // depth gradient away from the island shelf
    float dIsl = length(vP - uIsland);
    float shelf = 1.0 - smoothstep(1.1, 2.6, dIsl);
    vec3 sea = mix(uDeep, uShallow, clamp(shelf * 0.75 + 0.08 * vSwell, 0.0, 1.0));

    // reflected sky wash: brighter toward the far horizon (-z = away)
    float horiz = 1.0 - smoothstep(-16.0, -0.5, vP.y);
    sea = mix(sea, uSky, 0.37 * horiz * horiz + 0.012);

    // broken glints in a loose column mirrored under the sun on the left
    float col = 1.0 - smoothstep(0.2, 2.4, abs(vP.x + 1.4));
    float glint = noise(vP * vec2(9.0, 26.0) + vec2(0.0, uT * 1.7));
    glint = smoothstep(0.78, 0.97, glint) * col * (0.5 + 0.5 * vSwell);
    sea += uSun * glint * 0.85;

    // shallow caustic tracers hugging the shelf ring
    float caustic = noise(vP * vec2(16.0, 37.0) + vec2(uT * 0.5, -uT * 0.35));
    caustic = smoothstep(0.76, 0.94, caustic) * shelf;
    sea += uSun * caustic * 0.28;

    // lively surf tufts on an irregular shoreline ellipse, not a perfect ring
    vec2 shore = (vP - uIsland) * vec2(1.0, 1.45);
    float dShore = length(shore) - (1.1 + 0.16 * noise(vP * 3.0));
    float lip = 1.0 - smoothstep(0.02, 0.16, abs(dShore));
    float lap = 0.5 + 0.5 * sin(uT * 1.4 + atan(vP.y - uIsland.y, vP.x - uIsland.x) * 7.0);
    sea = mix(sea, vec3(0.93, 0.94, 0.9), clamp(lip * (0.35 + 0.4 * lap) * shelf, 0.0, 1.0));

    // soft broken dark reflection beneath the hero hull — radius ~0.4, faint
    vec2 rp = (vP - uShip) * vec2(1.0, 2.5);
    rp.x += noise(vP * 14.0 + uT * 0.8) * 0.06;
    float refl = exp(-dot(rp, rp) / 0.16);
    float broken = noise(vP * vec2(18.0, 7.0) + vec2(0.0, uT * 1.1));
    sea *= 1.0 - refl * broken * 0.26;

    // glowing foam lapping at the berth
    float foam = exp(-dot(rp, rp * vec2(4.0, 4.0)) * 6.0);
    foam *= smoothstep(0.35, 0.8, noise(vP * 22.0 + uT * 1.3));
    sea = mix(sea, vec3(0.92, 0.9, 0.84), clamp(foam * 0.55, 0.0, 1.0));

    // fine directional ripples — the lively board-sea read at harbor scale
    vec2 rp2 = vP;
    rp2.y += 0.024 * sin(rp2.x * 19.0 + rp2.y * 12.0 + uT * 1.4)
           + 0.018 * sin(rp2.x * 9.0 - uT * 0.8);
    float crest = noise(rp2 * vec2(8.0, 75.0) + vec2(0.4 * uT, 1.6 * uT));
    float detail = noise(rp2 * vec2(23.0, 145.0) - vec2(0.0, uT * 2.0));
    sea *= 0.86 + 0.23 * crest + 0.09 * detail;
    sea += vec3(0.3, 0.67, 0.65) *
      smoothstep(0.72, 0.92, crest * 0.7 + detail * 0.3) * 0.43;
    float streak =
      1.0 - smoothstep(0.10, 0.6, abs(vP.x + 0.18 - 0.08 * vP.y + (detail - 0.5) * 0.42));
    sea += uSun * streak * smoothstep(0.68, 0.9, crest * 0.65 + detail * 0.35) * 0.72;
    vec2 hull = vec2(vP.x + 0.34 * vP.y, vP.y - 0.34 * vP.x);
    float hd = length(
      (hull + vec2((detail - 0.5) * 0.055, (crest - 0.5) * 0.04)) * vec2(2.6, 6.0));
    sea *= 1.0 - 0.61 * (1.0 - smoothstep(0.68, 1.44, hd));
    sea = mix(
      sea, vec3(0.77, 0.93, 0.84),
      (1.0 - smoothstep(0.015, 0.14, abs(hd - 1.07))) *
        smoothstep(0.32, 0.75, detail) * 0.75);

    gl_FragColor = vec4(sea, 1.0);
    #include <colorspace_fragment>
  }
`;

export interface HarborWater {
  mesh: THREE.Mesh;
  update: (seconds: number) => void;
  dispose: () => void;
}

export function createHarborWater(): HarborWater {
  const geo = new THREE.PlaneGeometry(46, 34, 110, 80);
  const uniforms = {
    uT: { value: 0 },
    uShip: { value: new THREE.Vector2(0.12, 0.05) },
    uIsland: { value: new THREE.Vector2(0.59, -1.75) },
    uDeep: { value: new THREE.Color('#05536a') },
    uShallow: { value: new THREE.Color('#24baa8') },
    uSky: { value: new THREE.Color('#f7ca91') },
    uSun: { value: new THREE.Color('#ffd98e') },
  };
  const mat = new THREE.ShaderMaterial({ uniforms, vertexShader: vertex, fragmentShader: fragment });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(0, 0, -6);
  return {
    mesh,
    update: (seconds) => {
      uniforms.uT.value = seconds;
    },
    dispose: () => {
      geo.dispose();
      mat.dispose();
    },
  };
}
