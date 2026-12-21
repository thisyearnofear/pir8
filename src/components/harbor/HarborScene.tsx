'use client';

/**
 * HarborScene — the title painting. The inline layered SVG is the poster:
 * first paint, no-GL and reduced-motion fallback all in one. On capable
 * clients a lazily imported Three.js roadstead (`harborWorld`) mounts into a
 * sibling layer and reveals itself only after its first good render —
 * `.harbor-scene:has(.harbor-world[data-ready])` then hides the SVG. Any
 * failure (import rejection, GL loss, dispose) simply leaves the poster.
 */

import { useEffect, useRef } from 'react';
import type { HarborHandle } from './harborWorld';

export default function HarborScene({
  paused = false,
  still = false,
}: {
  /** Pause the 3D scene (menu open / user toggle / tab hidden). */
  paused?: boolean;
  /** Reduced-motion OS setting: keep the still poster, never create GL. */
  still?: boolean;
}) {
  const worldRef = useRef<HTMLDivElement>(null);
  const handleRef = useRef<HarborHandle | null>(null);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  useEffect(() => {
    // Gate on the OS media query directly — the provider prop can lag a
    // frame behind hydration, and a late flip must still be honored both
    // before the chunk download and again right before mounting.
    const reducedNow = () =>
      still || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reducedNow()) return;
    const node = worldRef.current;
    if (!node) return;
    let stale = false;
    import('./harborWorld')
      .then((m) => {
        if (stale || !node.isConnected || reducedNow()) return;
        const handle = m.mountHarbor(node, pausedRef.current);
        if (handle) handleRef.current = handle;
      })
      .catch(() => {
        // Chunk rejection or GL failure: the poster beneath stays on duty.
      });
    return () => {
      stale = true;
      handleRef.current?.dispose();
      handleRef.current = null;
    };
  }, [still]);

  useEffect(() => {
    handleRef.current?.setPaused(paused);
  }, [paused]);

  return (
    <div className="harbor-scene" aria-hidden="true">
      <div ref={worldRef} className="harbor-world" />

      <svg
        viewBox="0 0 1600 960"
        width="1600"
        height="960"
        preserveAspectRatio="xMidYMid slice"
        role="presentation"
      >
        <defs>
          <linearGradient id="hs-sky" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#8fb8a8" />
            <stop offset="0.28" stopColor="#b9c9a8" />
            <stop offset="0.42" stopColor="#e8cf9a" />
            <stop offset="0.5" stopColor="#f2d8a4" />
          </linearGradient>
          <linearGradient id="hs-sea" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#57b6ac" />
            <stop offset="0.35" stopColor="#2f8f8a" />
            <stop offset="0.75" stopColor="#14555f" />
            <stop offset="1" stopColor="#0b3542" />
          </linearGradient>
          <radialGradient id="hs-sun" cx="0.5" cy="0.5" r="0.5">
            <stop offset="0" stopColor="#fdf3d0" />
            <stop offset="0.55" stopColor="#f6d992" />
            <stop offset="1" stopColor="#f6d992" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="hs-sunpath" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#fbeec0" stopOpacity="0.75" />
            <stop offset="1" stopColor="#fbeec0" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="hs-sail" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#f6ecd4" />
            <stop offset="1" stopColor="#d9c9a2" />
          </linearGradient>
          <linearGradient id="hs-cliff" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#7c9455" />
            <stop offset="0.55" stopColor="#4f6b3d" />
            <stop offset="1" stopColor="#2e422a" />
          </linearGradient>
          <g id="hs-gull">
            <path
              d="M0,0 Q6,-6 12,-1 Q18,-6 24,0"
              fill="none"
              stroke="#2c3b3a"
              strokeWidth="2"
              strokeLinecap="round"
            />
          </g>
          <g id="hs-palm2">
            <path d="M0,0 C-1,-6 -2,-12 -1,-18" fill="none" stroke="#4a3520" strokeWidth="2.4" />
            <path
              d="M-1,-18 C-8,-20 -14,-18 -18,-13 C-11,-13 -5,-14 -1,-16 Z"
              fill="#31542e"
            />
            <path
              d="M-1,-18 C-9,-24 -15,-24 -20,-21 C-13,-18 -6,-17 -1,-16 Z"
              fill="#3c6a38"
            />
            <path
              d="M-1,-18 C5,-24 11,-25 17,-22 C10,-18 4,-16 -1,-16 Z"
              fill="#31542e"
            />
            <path
              d="M-1,-18 C7,-19 13,-17 16,-12 C9,-12 3,-14 -1,-16 Z"
              fill="#44804a"
            />
          </g>
          <g id="hs-house">
            <rect x="-9" y="-8" width="18" height="12" fill="#e8d9b4" />
            <path d="M-11,-8 L0,-16 L11,-8 Z" fill="#b04a2e" />
            <path d="M-6,-8 L0,-13 L6,-8 Z" fill="#a03e26" />
            <rect x="-3" y="-4" width="3" height="4" fill="#5a4632" />
          </g>
          <g id="hs-sloop">
            <path
              d="M-16,0 Q-10,5 0,5 Q12,5 16,-1 L0,-2 Z"
              fill="#3a2418"
            />
            <path d="M-3,-2 L-3,-22" stroke="#2a1c10" strokeWidth="1.6" />
            <path d="M-3,-22 L10,-4 L-3,-4 Z" fill="#e9dcbb" />
          </g>
        </defs>

        {/* ===== sky ===== */}
        <rect x="0" y="0" width="1600" height="480" fill="url(#hs-sky)" />
        <circle cx="980" cy="345" r="130" fill="url(#hs-sun)" />
        <circle cx="980" cy="345" r="58" fill="#f9e3ac" />
        <g className="hs-clouds" fill="#f4dfae" opacity="0.85">
          <path d="M120,150 Q260,128 420,146 Q560,162 700,148 L700,158 Q540,170 380,158 Q220,146 120,162 Z" />
          <path d="M760,96 Q900,82 1060,94 Q1200,104 1330,96 L1330,106 Q1180,116 1020,106 Q860,96 760,108 Z" />
          <path d="M480,210 Q640,194 830,206 L830,215 Q660,226 500,218 Z" opacity="0.6" />
          <path d="M1120,170 Q1260,158 1420,168 L1420,177 Q1280,186 1130,180 Z" opacity="0.55" />
        </g>

        {/* ===== distant ridgelines ===== */}
        <g className="hs-ridge" opacity="0.32" fill="#3e6a63">
          <path d="M0,392 L88,372 L150,386 L232,364 L318,388 L404,368 L488,384 L560,370 L642,390 L736,362 L818,382 L908,366 L996,388 L1086,364 L1168,380 L1256,368 L1342,386 L1436,362 L1520,378 L1600,368 L1600,430 L0,430 Z" />
          <path d="M240,384 L268,372 L296,386 Z M880,384 L910,370 L940,386 Z M1220,380 L1250,368 L1280,382 Z" opacity="0.6" />
        </g>
        <g className="hs-ridge2" opacity="0.5" fill="#2f5952">
          <path d="M0,420 L64,404 L140,418 L210,400 L296,420 L378,404 L470,418 L556,402 L648,422 L736,406 L826,418 L914,402 L1004,420 L1096,406 L1188,418 L1276,404 L1368,420 L1452,408 L1536,418 L1600,410 L1600,470 L0,470 Z" />
          <path d="M430,414 L458,402 L486,416 Z M1030,416 L1060,404 L1090,418 Z" opacity="0.55" />
        </g>
        <g opacity="0.72" fill="#24463f">
          <path d="M0,452 L96,440 L196,452 L300,438 L410,454 L520,442 L636,456 L746,444 L860,456 L972,444 L1086,456 L1200,446 L1312,458 L1424,448 L1530,456 L1600,452 L1600,505 L0,505 Z" />
        </g>

        {/* ===== sea ===== */}
        <rect x="0" y="452" width="1600" height="508" fill="url(#hs-sea)" />

        {/* luminous rippled sun path */}
        <g className="hs-sunpath">
          <path
            d="M940,460 L1020,460 L1080,960 L860,960 Z"
            fill="url(#hs-sunpath)"
            opacity="0.5"
          />
          {Array.from({ length: 22 }).map((_, i) => {
            const y = 470 + i * 22;
            const w = 40 + i * 12;
            const x = 980 + ((i * 37) % 3 - 1) * (8 + i * 2);
            return (
              <rect
                key={i}
                x={x - w / 2}
                y={y}
                width={w}
                height={i % 3 === 0 ? 3 : 2}
                rx="1"
                fill="#f8e7b4"
                opacity={Math.max(0.08, 0.55 - i * 0.02)}
              />
            );
          })}
        </g>

        {/* broken wave slivers */}
        <g className="hs-waves" fill="#bfe8dd">
          {Array.from({ length: 18 }).map((_, i) => {
            const x = 60 + ((i * 173) % 1500);
            const y = 560 + ((i * 97) % 340);
            const w = 26 + ((i * 31) % 40);
            return (
              <rect
                key={i}
                x={x}
                y={y}
                width={w}
                height={2}
                rx="1"
                opacity={0.14 + ((i * 7) % 3) * 0.06}
              />
            );
          })}
        </g>

        {/* curved breakers in the foreground */}
        <g className="hs-breakers" fill="none" stroke="#cdeee2" strokeLinecap="round">
          <path d="M-40,830 Q200,796 420,824" strokeWidth="3" opacity="0.5" />
          <path d="M80,872 Q340,840 560,866" strokeWidth="2.4" opacity="0.4" />
          <path d="M300,916 Q560,888 760,912" strokeWidth="2" opacity="0.32" />
        </g>

        {/* ===== right headland village + lighthouse ===== */}
        <g className="hs-headland">
          <path
            d="M1130,600 L1180,470 L1240,430 L1300,404 L1380,392 L1460,400 L1540,392 L1600,404 L1600,640 L1560,660 L1420,668 L1290,650 L1200,632 Z"
            fill="url(#hs-cliff)"
          />
          {/* shaded crag facets */}
          <path d="M1180,470 L1240,430 L1260,510 L1200,540 Z" fill="#3c5831" opacity="0.85" />
          <path d="M1300,404 L1380,392 L1360,500 L1290,520 Z" fill="#59794a" opacity="0.8" />
          <path d="M1420,430 L1500,412 L1520,560 L1440,580 Z" fill="#2e422a" opacity="0.7" />
          {/* sand ledges */}
          <path d="M1150,600 Q1220,586 1290,600 Q1250,616 1180,614 Z" fill="#dcb878" />
          <path d="M1330,630 Q1440,616 1560,632 Q1480,650 1360,646 Z" fill="#d0a866" />
          {/* village */}
          <use href="#hs-house" x="1260" y="470" />
          <use href="#hs-house" x="1300" y="452" transform="scale(0.9) translate(150,60)" />
          <use href="#hs-house" x="1350" y="478" transform="scale(1.1) translate(-110,-42)" />
          <use href="#hs-house" x="1408" y="470" transform="scale(0.85) translate(240,90)" />
          <use href="#hs-house" x="1460" y="500" transform="scale(1) translate(0,0)" />
          <use href="#hs-house" x="1520" y="486" transform="scale(0.9) translate(160,54)" />
          {/* palms on the ridge */}
          <use href="#hs-palm2" x="1220" y="430" />
          <use href="#hs-palm2" x="1348" y="410" transform="scale(1.1) translate(-110,-36)" />
          <use href="#hs-palm2" x="1440" y="408" transform="scale(0.85) translate(250,72)" />
          <use href="#hs-palm2" x="1548" y="428" />

          {/* lighthouse — foot anchored on a rocky base on the ridge */}
          <g className="hs-light">
            <path d="M1236,404 L1250,382 L1272,380 L1286,404 L1280,424 L1244,426 Z" fill="#3c4a3a" />
            <path d="M1242,404 L1256,392 L1276,394 L1280,410 L1250,414 Z" fill="#54624c" />
            <path d="M1252,300 L1268,300 L1272,404 L1248,404 Z" fill="#f2e9d2" />
            <path d="M1252,300 L1268,300 L1270,336 L1250,336 Z" fill="#c2452a" />
            <path d="M1250,352 L1270,352 L1271,370 L1249,370 Z" fill="#c2452a" opacity="0.9" />
            {/* gallery + lantern */}
            <rect x="1244" y="288" width="32" height="12" fill="#3a2c1e" />
            <rect x="1252" y="270" width="16" height="18" fill="#f6d992" />
            <rect x="1252" y="270" width="16" height="18" fill="none" stroke="#3a2c1e" strokeWidth="2" />
            <path d="M1248,270 L1272,270 L1260,258 Z" fill="#8f2f1f" />
            <path className="hs-pennant" d="M1260,258 L1260,246 L1284,250 L1260,254 Z" fill="#075ba8" />
            {/* rails */}
            <path d="M1244,288 L1244,282 M1252,288 L1252,282 M1260,288 L1260,282 M1268,288 L1268,282 M1276,288 L1276,282" stroke="#3a2c1e" strokeWidth="1.4" />
            {/* sweeping beam */}
            <path className="hs-beam" d="M1260,279 L1420,240 L1420,318 Z" fill="#f9e3ac" opacity="0.18" />
          </g>

          {/* jetty with pilings */}
          <g className="hs-jetty">
            <path d="M1180,608 L1080,650 L1096,660 L1196,618 Z" fill="#5d4026" />
            <path d="M1176,614 L1184,640 M1140,628 L1148,654 M1108,642 L1116,668" stroke="#3a2817" strokeWidth="4" />
            <path d="M1180,610 L1082,652" stroke="#7a5636" strokeWidth="2" />
          </g>
        </g>

        {/* ===== hero tall ship ===== */}
        <g className="hs-hero">
          {/* reflection */}
          <g className="hs-reflection" opacity="0.28">
            <path
              d="M850,660 Q950,690 1100,668 Q1050,706 940,700 Q870,692 850,660 Z"
              fill="#0e3d46"
            />
            <path d="M900,700 Q980,718 1050,706" stroke="#bfe8dd" strokeWidth="2" fill="none" opacity="0.5" />
          </g>
          {/* hull ripples */}
          <g className="hs-ripples" fill="none" stroke="#bfe8dd" strokeLinecap="round">
            <ellipse className="hs-ripple" cx="930" cy="662" rx="150" ry="10" strokeWidth="2" opacity="0.45" />
            <ellipse className="hs-ripple2" cx="980" cy="668" rx="200" ry="13" strokeWidth="1.6" opacity="0.3" />
          </g>
          {/* hull */}
          <path
            d="M830,560 Q840,600 872,634 Q920,662 1000,664 Q1090,660 1140,628 Q1170,606 1180,576 L1180,560 L1160,552 L860,540 Z"
            fill="#3b2417"
          />
          <path
            d="M830,560 L1180,560 L1180,576 Q1170,606 1140,628 Q1090,660 1000,664 L995,664 Q1085,656 1132,624 Q1158,604 1168,576 L846,570 Q838,568 830,560 Z"
            fill="#2a1a10"
            opacity="0.85"
          />
          {/* hull planking — layered strakes give the side its curve */}
          <g stroke="#241708" strokeWidth="1.6" fill="none" opacity="0.8">
            <path d="M846,596 Q1000,608 1162,592" />
            <path d="M856,614 Q1000,628 1150,608" />
            <path d="M870,632 Q1000,646 1136,626" />
          </g>
          {/* gold trim */}
          <path d="M838,568 L1174,568" stroke="#c9a24a" strokeWidth="3" fill="none" />
          <path d="M850,580 Q1000,588 1168,578" stroke="#c9a24a" strokeWidth="1.4" fill="none" opacity="0.7" />
          {/* gunports */}
          <g fill="#120a06">
            <rect x="886" y="586" width="12" height="10" rx="1" />
            <rect x="926" y="589" width="12" height="10" rx="1" />
            <rect x="966" y="591" width="12" height="10" rx="1" />
            <rect x="1006" y="591" width="12" height="10" rx="1" />
            <rect x="1046" y="589" width="12" height="10" rx="1" />
            <rect x="1086" y="585" width="12" height="10" rx="1" />
          </g>
          {/* sterncastle */}
          <path d="M830,560 L860,540 L912,540 L900,560 Z" fill="#4a2f1c" />
          <path d="M836,552 L896,552" stroke="#c9a24a" strokeWidth="1.6" />
          {/* bowsprit */}
          <path d="M1172,552 L1252,514" stroke="#2a1a10" strokeWidth="5" strokeLinecap="round" />
          {/* masts */}
          <path d="M920,544 L920,330" stroke="#2a1a10" strokeWidth="6" />
          <path d="M1030,546 L1030,300" stroke="#2a1a10" strokeWidth="6" />
          <path d="M1120,548 L1120,360" stroke="#2a1a10" strokeWidth="5" />
          {/* yards */}
          <path d="M860,384 L982,372" stroke="#2a1a10" strokeWidth="4" />
          <path d="M862,452 L980,442" stroke="#2a1a10" strokeWidth="4" />
          <path d="M960,344 L1102,330" stroke="#2a1a10" strokeWidth="4" />
          <path d="M962,424 L1100,412" stroke="#2a1a10" strokeWidth="4" />
          <path d="M1076,404 L1164,394" stroke="#2a1a10" strokeWidth="3.4" />
          {/* billowed sails — bellied trapezoids, seamed */}
          <g fill="url(#hs-sail)" stroke="#b9a97f" strokeWidth="1.2">
            <path d="M866,380 Q920,368 976,376 Q971,402 980,425 Q926,412 860,428 Q874,403 866,380 Z" />
            <path d="M868,448 Q920,436 976,444 Q973,474 982,520 Q928,504 862,522 Q876,486 868,448 Z" />
            <path d="M966,340 Q1030,326 1096,336 Q1091,364 1100,390 Q1040,376 960,392 Q974,364 966,340 Z" />
            <path d="M968,420 Q1030,408 1096,416 Q1093,448 1102,492 Q1040,476 962,494 Q976,456 968,420 Z" />
            <path d="M1080,400 Q1120,392 1158,398 Q1154,422 1162,442 Q1120,432 1074,444 Q1086,422 1080,400 Z" />
          </g>
          <g stroke="#a6956a" strokeWidth="0.8" fill="none" opacity="0.7">
            <path d="M900,378 Q918,396 916,418 M946,376 Q950,398 944,418" />
            <path d="M900,446 Q920,470 916,498 M948,442 Q950,470 944,498" />
            <path d="M1000,338 Q1018,362 1014,386 M1058,334 Q1060,362 1054,386" />
            <path d="M1000,418 Q1020,444 1016,472 M1060,414 Q1062,444 1056,472" />
          </g>
          {/* rigging */}
          <g stroke="#1e1208" strokeWidth="1" opacity="0.8" fill="none">
            <path d="M920,330 L860,540 M920,330 L980,540 M920,380 L866,540 M920,380 L976,540" />
            <path d="M1030,300 L960,540 M1030,300 L1100,540 M1030,344 L966,540 M1030,344 L1096,540" />
            <path d="M1120,360 L1070,548 M1120,360 L1170,560 M1030,300 L920,330 M1120,360 L1030,330" />
            <path d="M1252,514 L1120,360 M1252,514 L1030,330" />
          </g>
          {/* pennants */}
          <path className="hs-pennant" d="M920,330 L920,318 L958,324 L920,330 Z" fill="#075ba8" />
          <path className="hs-pennant" d="M1030,300 L1030,286 L1076,293 L1030,300 Z" fill="#075ba8" />
          <path className="hs-pennant" d="M1120,360 L1120,350 L1150,355 L1120,360 Z" fill="#c2452a" />
          {/* anchor line */}
          <path d="M846,566 Q830,610 838,650" stroke="#241a12" strokeWidth="2.4" fill="none" opacity="0.7" />
        </g>

        {/* ===== skiff + receding sails ===== */}
        <g className="hs-skiff">
          <use href="#hs-sloop" x="640" y="720" transform="scale(1.4) translate(-270,-210)" />
        </g>
        <g className="hs-cutter" opacity="0.85">
          <use href="#hs-sloop" x="300" y="470" transform="scale(0.7) translate(120,200)" />
        </g>
        <g opacity="0.55">
          <path d="M180,470 L186,440 L192,470 Z" fill="#e9dcbb" />
          <path d="M186,470 L198,470 L186,440 Z" fill="#d9cba6" />
          <path d="M120,486 L128,462 L138,486 Z" fill="#e9dcbb" />
        </g>

        {/* ===== gulls ===== */}
        <g className="hs-gulls">
          <use href="#hs-gull" className="hs-g1" x="480" y="180" />
          <use href="#hs-gull" className="hs-g2" x="540" y="150" transform="scale(0.8) translate(140,40)" />
          <use href="#hs-gull" className="hs-g3" x="760" y="120" transform="scale(0.65) translate(420,66)" />
          <use href="#hs-gull" className="hs-g4" x="1330" y="140" transform="scale(0.75) translate(450,48)" />
          <use href="#hs-gull" className="hs-g5" x="1390" y="180" transform="scale(0.6) translate(930,120)" />
        </g>
      </svg>
    </div>
  );
}
