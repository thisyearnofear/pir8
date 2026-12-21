/**
 * Shaders for the chart table. See DESIGN.md §1 and MOTION.md.
 *
 * Two materials do all the visual work:
 *   1. The chart surface — ink-wash sea, vellum land, brass grid, lantern falloff.
 *   2. The fog layer  — density driven by the real intel projection, so the
 *      signature visual is the game's actual hidden information.
 *
 * Both read from a 10x10 data texture. The texture is the single source of
 * truth for what the board looks like, which is why the board cannot drift out
 * of sync with the rules.
 */

export const noiseChunk = /* glsl */ `
  float p8Hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  float p8Noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(p8Hash(i), p8Hash(i + vec2(1.0, 0.0)), u.x),
      mix(p8Hash(i + vec2(0.0, 1.0)), p8Hash(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  float p8Fbm(vec2 p) {
    float value = 0.0;
    float amplitude = 0.5;
    for (int i = 0; i < 4; i++) {
      value += amplitude * p8Noise(p);
      p *= 2.03;
      amplitude *= 0.5;
    }
    return value;
  }
`;

export const chartVertex = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

export const chartFragment = /* glsl */ `
  precision highp float;

  ${noiseChunk}

  uniform sampler2D uTerrain;
  uniform vec2  uGrid;
  uniform vec2  uUvScale;    // >1 shrinks the playable area inside the sheet
  uniform float uUnroll;     // 03 UNROLL: 0 = rolled shut, 1 = fully laid out
  uniform float uTime;
  uniform vec2  uLamp;       // lamp position in cell space
  uniform float uLampPower;
  uniform vec2  uSelected;   // selected cell in cell space, or (-9,-9)
  uniform float uStorm;      // 0..1 — settled storm intensity on the board
  uniform float uFront;      // 0..1 — storm-front sweep progress (14 STORM-FRONT)
  uniform float uFog;        // 0..1 — active fog weather on the board
  uniform bool  uOpenSea;    // canvas stretches past the board: open water, no sheet
  uniform float uCloseup;    // 1 during a broadside closeup: grid & ticks fade out
  uniform float uBand;       // weather transition: travelling shadow band x in cells (off <0)

  uniform vec3 uInk;
  uniform vec3 uVellum;
  uniform vec3 uBrass;
  uniform vec3 uSignal;
  uniform vec3 uThreat;
  uniform vec3 uLampCol;

  varying vec2 vUv;

  float p8Segment(vec2 p, vec2 a, vec2 b) {
    vec2 pa = p - a;
    vec2 ba = b - a;
    float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
    return length(pa - ba * h);
  }

  float p8Line(vec2 p, vec2 a, vec2 b, float width) {
    return 1.0 - smoothstep(width, width + 0.008, p8Segment(p, a, b));
  }

  // Cell type ids, matching TerritoryCellType order on the CPU side.
  // 0 water, 1 island, 2 port, 3 treasure, 4 storm, 5 reef, 6 whirlpool
  vec3 terrainColor(float t) {
    if (t < 0.5) return mix(uInk, uSignal, 0.10);
    if (t < 1.5) return mix(uInk, uVellum, 0.50);
    if (t < 2.5) return mix(uInk, uBrass, 0.62);
    if (t < 3.5) return mix(uInk, uLampCol, 0.42);
    if (t < 4.5) return mix(uInk, uThreat, 0.32);
    if (t < 5.5) return mix(uInk, uVellum, 0.20);
    return mix(uInk, uSignal, 0.28);
  }

  void main() {
    // uvc: 0..1 across the playable board, <0 or >1 outside the sheet
    vec2 uvc = (vUv - 0.5) * uUvScale + 0.5;

    // 03 UNROLL: the chart lays itself left to right behind a soft roll edge.
    if (uUnroll < 1.0 && uvc.x > uUnroll) discard;
    float rollEdge = uUnroll < 1.0 ? smoothstep(uUnroll - 0.035, uUnroll, uvc.x) : 0.0;

    // Inside the playable square the data texture drives terrain; beyond it
    // the open sea just samples "current intel water" — no frame, no shading.
    float edge = min(min(uvc.x, 1.0 - uvc.x), min(uvc.y, 1.0 - uvc.y));
    bool insideBoard = edge >= 0.0;
    vec4 data = insideBoard ? texture2D(uTerrain, uvc) : vec4(0.0625, 0.0, 1.0, 1.0);
    float type  = floor(data.r * 16.0 + 0.5) - 1.0;
    float owner = floor(data.g * 8.0 + 0.5);
    float intel = data.b;

    vec2 p = uvc * uGrid;

    // ---- ink wash: two octaves of drifting noise. On the open sea the
    // octaves stretch into long painterly swell/glint bands instead of the
    // tight cloudy noise that reads as paper grain on the small sheet.
    vec2 swell = vec2(p.x * 0.56, p.y * 1.65);
    float n1 = p8Fbm((uOpenSea ? swell : p * 1.6) + vec2(uTime * 0.030, uTime * 0.021));
    float n2 = p8Fbm((uOpenSea ? vec2(p.x * 1.55, p.y * 5.0) : p * 3.4) - vec2(uTime * 0.050, uTime * 0.040));
    float wash = n1 * 0.65 + n2 * 0.35;

    // Sunlit water is the base: surveyed land and harbors blend into it as
    // continuous terrain (rounded by distance from the cell centre), not
    // tinted squares. On the open sea the terrain tint fades to a whisper —
    // the sculpted miniatures and the shoal rims carry the reading instead.
    vec3 sea = mix(vec3(0.035, 0.245, 0.285), vec3(0.12, 0.51, 0.49), smoothstep(0.16, 0.84, wash));
    if (uOpenSea) {
      // A calm lagoon centred top-left (the sun quarter), falling off to
      // deeper blue at the margins, with sun-glint bands on the swell.
      float bay = 1.0 - smoothstep(0.15, 1.15, length(uvc - vec2(0.38, 0.62)) + (wash - 0.5) * 0.18);
      sea = mix(vec3(0.012, 0.108, 0.185), vec3(0.035, 0.385, 0.38), bay) * (0.86 + 0.29 * wash);
      sea += vec3(0.115, 0.165, 0.14) * smoothstep(0.694, 0.8, n2);
      // One low-frequency swell field, shared with the hull heel/heave on the
      // CPU side — same world coordinates (board-centred, sea-plane z).
      vec2 atSea = vec2(p.x - uGrid.x * 0.5, uGrid.y * 0.5 - p.y);
      float sw = sin(atSea.x * 0.55 + uTime * 0.8) * 0.6 + sin(atSea.y * 0.42 - uTime * 0.62) * 0.4;
      sea *= 1.0 + sw * 0.045 + uStorm * sw * 0.08;
    }
    vec3 col = mix(sea, terrainColor(type), step(0.5, type) * (1.0 - smoothstep(0.13, 0.38, length(fract(p) - 0.5))) * (uOpenSea ? 0.26 : 1.0));
    float waterMask = uOpenSea ? 1.0 : step(type, 0.5);

    // ---- weather, on open water only. Reuses the same noise octaves — no
    // new passes. Storm: deeper verdigris sea + fine diagonal whitecaps.
    // Fog: pale banks rolling over the surface.
    //
    // 14 STORM-FRONT: a ragged cloud-shadow wall travels top-left → bottom
    // -right once per confirmed storm. swept darkens only water already
    // crossed while the wall itself carries cloud shadow, spindrift and
    // rain; once the front passes, wet settles back to plain uStorm.
    float frontAxis = uvc.x + 0.32 * (0.5 - uvc.y);
    float frontX = 1.8 * uFront - 0.4;
    float ragged = (n1 - 0.5) * 0.28 + (n2 - 0.5) * 0.09;
    float offset = frontX - frontAxis + ragged;
    float pass = smoothstep(0.0, 0.14, uFront) * (1.0 - smoothstep(0.86, 1.0, uFront));
    float swept = smoothstep(-0.085, 0.085, offset);
    float wet = uOpenSea ? mix(uStorm, swept, pass) : uStorm;
    float wall = pass * (1.0 - smoothstep(0.018, 0.19, abs(offset)));

    if (wet > 0.001 || wall > 0.0) {
      col = mix(col, mix(uInk, uSignal, 0.38), wet * 0.45 * waterMask);
      float cap = smoothstep(
        0.78,
        0.94,
        p8Noise(p * 7.0 + n2 * 3.0 + vec2(uTime * 0.55, -uTime * 0.38))
      );
      col += cap * uVellum * 0.045 * wet * waterMask;
      if (uOpenSea) {
        // Settled storm sea cools to a deep readable indigo — never black —
        // and the sun's glint dims with it.
        col = mix(col, col * vec3(0.45, 0.52, 0.80) + vec3(0.002, 0.007, 0.04), wet * 0.92);
        // The crossing wall: a broken cloud-bank shadow ragged with the sea
        // noise, laced with pale windblown spindrift bands.
        col *= 1.0 - wall * (0.38 + 0.25 * n1);
        // Spindrift only exists while the wall is actually crossing.
        if (pass > 0.0) {
          vec2 sprayUv = vec2(p.x * 3.3, (p.y + 0.17 * p.x) * 12.0);
          float drift = p8Noise(sprayUv + vec2(-uTime * 2.1, uTime * 1.4) + (n2 - 0.5) * 1.8);
          float spray = smoothstep(0.62, 0.91, drift) * smoothstep(0.28, 0.68, n1);
          col += vec3(0.56, 0.79, 0.85) * wall * (0.025 + 0.33 * spray);
        }
        // Whitecaps curling in the wind direction in the front's lee.
        float leeCaps = smoothstep(
          0.72, 0.94,
          p8Noise(vec2(p.x * 2.8, (p.y + 0.17 * p.x) * 8.0) + vec2(-uTime * 0.7, uTime * 0.3) + n2)
        );
        col += leeCaps * uVellum * 0.05 * wet * swept * (1.0 - wall);
        // Sparse bright diagonal rain streaks, only while the front moves.
        if (pass > 0.0) {
          vec2 rainPos = vec2(p.x + 0.40 * p.y, p.y) * vec2(8.0, 2.6);
          rainPos.y += uTime * 7.0;
          vec2 rid = floor(rainPos);
          vec2 f = fract(rainPos);
          float seedRain = p8Hash(rid);
          float rain = step(0.76, seedRain)
            * (1.0 - smoothstep(0.0, 0.105, abs(f.x - (0.15 + 0.70 * seedRain))))
            * smoothstep(0.0, 0.20, f.y)
            * (1.0 - smoothstep(0.20, 0.90, f.y));
          col += vec3(0.42, 0.61, 0.75) * rain * wet * pass;
        }
      }
    }
    if (uFog > 0.001) {
      float bank = smoothstep(0.42, 0.78, wash);
      col = mix(col, uVellum * 0.82, bank * 0.34 * uFog * waterMask);
    }

    vec2 cellUv = fract(p);
    vec2 cellId = floor(p);
    vec2 q = cellUv - 0.5;
    float seed = p8Hash(cellId + vec2(3.7, 9.1));

    // ---- sea-chart soundings: fine contour lines, not a flat blue fill
    float contour = smoothstep(
      0.965,
      1.0,
      abs(sin((n1 * 4.2 + p.x * 0.17 + p.y * 0.11) * 3.14159265))
    );
    col += contour * uVellum * 0.012 * waterMask;

    // ---- surveyed landmasses on the open sea grow a painted shoal: aqua
    // shelf, broken ochre sand and a drifting white tide line, fading out by
    // the half-cell radius so no square edge is ever implied.
    if (uOpenSea && type > 0.5 && type < 2.5 && intel > 0.75) {
      float shore = length(q)
        + 0.05 * sin(3.0 * atan(q.y, q.x) + seed * 6.28)
        + 0.028 * sin(5.0 * atan(q.y, q.x) - seed * 5.0);
      float shoal = 1.0 - smoothstep(0.22, 0.49, shore);
      col = mix(col, vec3(0.15, 0.65, 0.54), shoal * 0.82);
      col = mix(col, vec3(0.93, 0.9, 0.62), 1.0 - smoothstep(0.28, 0.32, shore));
      col += vec3(0.48) * (0.35 + 0.65 * n2)
        * (1.0 - smoothstep(0.008, 0.036, abs(shore - 0.36 - 0.018 * sin(uTime * 1.6 + seed * 5.0))));
    }

    // ---- hand-drawn chart symbology. Terrain is shape as well as colour, so
    // the board stays readable for colour-blind players and under fog edges.
    if (type > 0.5 && type < 1.5) {
      // Island: an irregular inked coast instead of a flat tinted square.
      float angle = atan(q.y, q.x);
      float radius = length(q);
      float coast = 0.24
        + 0.045 * sin(angle * 3.0 + seed * 6.2831853)
        + 0.025 * sin(angle * 5.0 - seed * 4.0);
      float fill = 1.0 - smoothstep(coast, coast + 0.018, radius);
      float shoreline = 1.0 - smoothstep(0.0, 0.014, abs(radius - coast));
      col = mix(col, mix(uInk, uVellum, 0.58), fill * 0.78);
      col = mix(col, uVellum, shoreline * 0.38);
    }

    if (!uOpenSea && type > 1.5 && type < 2.5) {
      // Port: anchor/harbour mark in brass ink. On the open sea the sculpted
      // quay and buildings carry the port; the ink stays away.
      float ring = 1.0 - smoothstep(0.010, 0.020, abs(length(q) - 0.18));
      float stem = p8Line(q, vec2(0.0, -0.16), vec2(0.0, 0.18), 0.012);
      float crossbar = p8Line(q, vec2(-0.12, 0.055), vec2(0.12, 0.055), 0.012);
      float anchorMark = max(ring, max(stem, crossbar));
      col = mix(col, uBrass * 1.22, anchorMark * 0.75);
    }

    if (type > 2.5 && type < 3.5) {
      // Treasure: a surveyed X, in the same lamp ink as the reward itself.
      float xA = p8Line(q, vec2(-0.14, -0.14), vec2(0.14, 0.14), 0.014);
      float xB = p8Line(q, vec2(-0.14, 0.14), vec2(0.14, -0.14), 0.014);
      col = mix(col, uLampCol, max(xA, xB) * 0.88);
    }

    if (type > 3.5 && type < 4.5) {
      // Storm: one hard-edged lightning sigil.
      float bolt = max(
        p8Line(q, vec2(0.05, 0.23), vec2(-0.05, 0.03), 0.016),
        max(
          p8Line(q, vec2(-0.05, 0.03), vec2(0.07, 0.02), 0.016),
          p8Line(q, vec2(0.07, 0.02), vec2(-0.03, -0.22), 0.016)
        )
      );
      col = mix(col, uThreat * 1.15, bolt * 0.85);
    }

    if (type > 4.5 && type < 5.5) {
      // Reef: three pale rocks breaking the surface.
      float rockA = 1.0 - smoothstep(0.035, 0.055, length(q - vec2(-0.12, 0.08)));
      float rockB = 1.0 - smoothstep(0.030, 0.050, length(q - vec2(0.08, 0.12)));
      float rockC = 1.0 - smoothstep(0.040, 0.060, length(q - vec2(0.04, -0.10)));
      float rocks = max(rockA, max(rockB, rockC));
      col = mix(col, uVellum, rocks * 0.46);
    }

    if (type > 5.5) {
      // Whirlpool: concentric sounding rings in verdigris ink.
      float radius = length(q);
      float ringA = 1.0 - smoothstep(0.0, 0.012, abs(radius - 0.085));
      float ringB = 1.0 - smoothstep(0.0, 0.012, abs(radius - 0.165));
      float ringC = 1.0 - smoothstep(0.0, 0.012, abs(radius - 0.245));
      float swirl = max(ringA, max(ringB * 0.85, ringC * 0.65));
      col = mix(col, uSignal, swirl * 0.55);
    }

    // ---- lantern glint on open water
    float ridge = pow(smoothstep(0.70, 0.98, n2), 6.0);
    col += ridge * uLampCol * (uOpenSea ? 0.22 : 0.55) * uLampPower * mix(0.18, 1.0, waterMask);

    // ---- grid. Brass hairlines on the sheet; on the open sea just quiet
    // ivory seam lines and tiny intersection ticks, inside the board only.
    vec2 toEdge = min(cellUv, 1.0 - cellUv);
    float edgeDist = min(toEdge.x, toEdge.y);
    float hairline = (1.0 - smoothstep(0.0, 0.022, edgeDist)) * (1.0 - uCloseup);
    if (!uOpenSea) {
      col = mix(col, uBrass * 1.15, hairline * 0.16);
    } else if (insideBoard) {
      col = mix(col, uVellum, hairline * 0.055);
      col = mix(col, uVellum, 0.25 * (1.0 - uCloseup) * (1.0 - smoothstep(0.008, 0.026, length(toEdge))));
    }

    // ---- weather hand-off: a travelling shadow band crosses the sea, then
    // the illumination eases. Band position is in cell-space x.
    if (uBand > -0.5 && uBand < uGrid.x + 0.5) {
      col *= 1.0 - 0.36 * (1.0 - smoothstep(0.0, 1.8, abs(p.x - uBand)));
    }

    // ---- ownership wash (never the only signal: the DOM adds a text flag)
    if (owner > 0.5) {
      vec3 ownCol = owner < 1.5 ? uSignal : (owner < 2.5 ? uThreat : uBrass);
      float breathe = 0.14 + 0.05 * sin(uTime * 0.9 + p.x * 0.7 + p.y * 0.4);
      col = mix(col, ownCol, breathe * mix(0.35, 1.0, intel) * (1.0 - smoothstep(0.30, 0.50, length(q))));
    }

    // ---- stale intel is desaturated, not just dimmer
    float stale = step(0.25, intel) * step(intel, 0.75);
    col = mix(col, vec3(dot(col, vec3(0.299, 0.587, 0.114))), stale * 0.45);

    // ---- daylight falloff: gentler than the lantern — the sea is lit, not spotlit
    float lampDist = distance(uvc, uLamp / uGrid);
    float fall = 1.0 - smoothstep(0.10, 1.05, lampDist);
    col *= mix(0.66, 1.16, fall * uLampPower);

    // ---- the selected cell gets a lamp-coloured bloom
    float selDist = distance(p, uSelected);
    col += uLampCol * (1.0 - smoothstep(0.0, 1.15, selDist)) * 0.10;

    // ---- chart edge: a brass band at the sheet line, open water beyond.
    // On the open sea there is no sheet — the boundary lives in the DOM
    // corner ticks, not in the water.
    if (!uOpenSea) {
      float rough = 0.010 + 0.008 * p8Noise(uvc * uGrid * 6.0);
      float inSheet = smoothstep(0.0, rough, edge);
      col = mix(vec3(0.10, 0.36, 0.40), col, inSheet);
      col = mix(col, uBrass * 0.70, (1.0 - smoothstep(0.0, 0.005, edge)) * 0.55);
    }

    // The roll itself casts a soft shadow just behind the leading edge.
    col *= mix(1.0, 0.45, rollEdge);

    gl_FragColor = vec4(col, 1.0);

    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export const fogVertex = chartVertex;

export const fogFragment = /* glsl */ `
  precision highp float;

  ${noiseChunk}

  uniform sampler2D uIntel;
  uniform vec2  uGrid;
  uniform float uUnroll;     // kept in step with the sheet: the fog bank unrolls with the chart
  uniform float uTime;
  uniform float uDensity;

  varying vec2 vUv;

  void main() {
    // The fog plane is exactly the playable square, so raw vUv tracks the sheet.
    if (vUv.x > uUnroll) discard;
    float intel = texture2D(uIntel, vUv).b;

    // hidden = 1.0 fog, stale = 0.55, current = 0.0
    float fogAmount = (1.0 - intel) * uDensity;
    if (fogAmount < 0.01) discard;

    // Two drifting octaves so the bank rolls rather than sits.
    vec2 drift = vec2(uTime * 0.011, -uTime * 0.007);
    float bank = p8Fbm(vUv * uGrid * 1.25 + drift);
    float fine = p8Fbm(vUv * uGrid * 3.10 - drift * 1.7);

    float alpha = fogAmount * (0.28 + 0.72 * bank) * (0.72 + 0.28 * fine);
    alpha = smoothstep(0.02, 0.80, alpha);

    // Cold sea mist, a little warmer where the lantern reaches it.
    vec3 cold = vec3(0.075, 0.105, 0.125);
    vec3 warm = vec3(0.230, 0.215, 0.185);
    vec3 fogCol = mix(cold, warm, bank * 0.55);

    gl_FragColor = vec4(fogCol, alpha * 0.94);

    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;
