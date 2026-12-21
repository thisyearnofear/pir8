# A living miniature sea

PIR8 should reward moving a ship even before it rewards winning. Same chart, rules, practice store and public proof boundary; never a standalone competition client. A storm in Blackwater is scripted practice, not proof of oracle delivery.

## What changes

1. **World before controls.** The desktop capture at 1366 x 768 shrank from 461 to 437 to 417 px as text wrapped. Keep all 100 squares stable; aim for 75–85% of laptop height, full usable phone width. Extend a quiet sea beyond the board. Keep helm, score, round, weather, mute and menu. Move receipts, inventory, settings and exit into the logbook. The Blackwater gold race has no speed score: no bonus clock. Ordinary matches retain their legal orders.
2. **One question at a time.** Fire, read the shift from 8 to 2 gold, compare the port and wreck on the chart. Preview a destination, see its normal and blocked return, then explicitly sail. Never disclose the rival order. Claim, then hold. Show settled gains or denial at the point of resolution. Keep the final chart behind the verdict, a short explanation, replay and challenge; expand the log on request.
3. **Daylight miniatures.** Painted timber, ivory cloth, blue and vermilion pennants, sand, small harbors and irregular shores. Water is quieter than the fleet. Use the existing wake, recoil, foam and weather clock, without camera travel during input. Preserve flat view, keyboard equivalents, touch, non-color cues and reduced motion.
4. **Sound at model scale.** Short hollow pop, no routine sub-boom, soft impact, low water, sail flutter, a restrained bell on a secured port and a small musical cadence instead of a sustained fanfare. No hover chatter. Salvage and denial follow the receipt, never the click. Audition -23 to -20 LUFS integrated, 3–5 dB ambience duck and 1.5–3 s resolutions as starting points, not guarantees. No paid assets.
5. **Verify.** Compare desktop and phone recordings for all four results (30:28, 26:28, 28:28, 36:28), preview/cancel, mute, replay, keyboard, chart alignment and no audio leaks. Measure the master, then listen on a phone and laptop. Longer-term: test whether the safe port is too dominant, scouting tells, more differentiated ship actions and optional replay close-ups. No balance or protocol changes in this pass.

## Previous checkpoint — framed chart

Production build passed. The desktop grid holds at 568 px (74% of 768 px height), the phone grid at 374 px (390 px wide), from opening through preview and receipt. All 100 cell centers remained reachable. The four outcomes passed before the last narrow-header and mobile 3D adjustments; desktop port and mobile wreck were recorded again on the final build with the 3D chart, score, challenge, rematch, exit and persistent mute checked. The 320 px capture is a layout check, not a physical-device test. See [sound measurements](sound-design.md). The square frame and the space above and below a portrait chart are still visible; these are not final art sign-off.

## Archipelago pass — open sea

The chart is now one continuous sea, including beneath the Blackwater orders. Only the square inside the four ivory corner marks is playable. The painted headlands and compass are scenery, never targets. `ChartStage` measures its host and the 10×10 board separately and uses their ratio for the camera and shader. Keep the orthographic camera centred on the hit grid, including when the device rotates. Flat mode still works with **T** or the logbook.

Surveyed islands have palms, sand and tide lines. Ports have a pier and distinct roofs. Sloops carry a triangular sail; larger ships have two square sails. A blue swallowtail and a vermilion point distinguish fleets. Visible broadsides share one 400 ms sequence for muzzle, tracer, powder, recoil and spray. These are visual changes, not new rules or sounds.

**Local QA:** the private Chromium production run passed all four score paths, including challenge, replay, exit and persistent mute. Across opening, choice, preview and receipt the grid stayed at 592 px on 1366×768 and 374 px on 390×844. All 100 cell centres remained reachable. The respective drawing buffers were 1366×796 and 390×843, inside the 1.85 megapixel ceiling. The cap limits pixel work, not a frame-rate guarantee. Physical Safari and device listening are outstanding. Raw screenshots, browser event logs and two recordings are in the local `.screens/daytona/coast/` directory.

## Design references

- [Bad North](https://www.nintendo.com/en-gb/News/2018/April/Interview-Taking-on-hordes-of-invading-Vikings-in-Bad-North-1368315.html) and [Martin Kvale](https://www.asoundeffect.com/bad-north-sound/): simple commands, deep simulation, sound sized to the miniature.
- [Little Kingdom Chess](https://tympanus.net/codrops/2026/12/16/3d-chess-game-threejs-webgpu/): actor, reaction, aftermath; the environment answers movement.
- [Into the Breach](https://www.gamedeveloper.com/design/-i-into-the-breach-i-dev-on-ui-design-sacrifice-cool-ideas-for-the-sake-of-clarity-every-time-): show consequences, preserving PIR8's hidden information.
- [Susurrus](https://tympanus.net/codrops/2026/04/24/susurrus-crafting-a-cozy-watercolor-world-with-three-js-and-shaders/), [Mini Metro](https://disasterpeace.com/blog/mini-metro.postmortem.html) and [Townscaper](https://steamdb.info/patchnotes/6028072/): atmosphere, responsive musical cues and small tactile pleasures.

## Living harbor + cinematic engagement

The title is now a living roadstead, not a dashboard. `HarborScene` paints the first frame with a lightweight layered SVG, then replaces it only after the procedural Three.js harbor has drawn a real frame. The layered poster remains the reduced-motion and no-WebGL fallback. The interface supplies Set Sail (Blackwater, instant-practice fallback), Daily Storm, Watch a Battle, Captain's Log, the wallet button and the "Harbor menu" native dialog (the previous callbacks plus lazy `LobbyBrowser`/`CompetitivePlatform`).

A shared camera store (`src/lib/voyageCamera.ts`, `useSyncExternalStore`) feeds the "Camera mode" select in the harbor menu and the voyage logbook. First Blackwater defaults to `cinematic`; after one shot has visibly begun (`pir8_seen_broadside`) the default relaxes to `balanced`; `tactical` is the overhead ortho. Reduced motion always forces tactical.

Strategic mode pitches the board: the board box flattens (aspect `1/depth`, depth 0.82 / 0.92 mobile) and the open-sea ortho camera tilts to `asin(depth)` — the sea plane stays affine with the DOM hit grid. Fleet gained real rigging: hanging cambered sails (sterncastle, gunport rows, yards, taller masts), a shared `swell(x,z,t)` field driving water bands + heel/heave/yaw, heading-along-route with lingering wakes and arrival rings, a travelling weather shadow band (`uBand`) and gulls over the margins only.

The Blackwater closeup (`data-engagement`, `engagement` prop → `startShot`): a separate `PerspectiveCamera` cuts to a low broadside on a confirmed visible kill; `uCloseup` fades grid/ticks, the sea plane stretches ×12, CSS hides every DOM layer over the water and the grid goes `inert`. Staggered muzzle trio, tracer ≤160ms, powder ~0.9s, capsize over the middle 55%, lingering ring, camera rising home in the last 18%. Esc, "Skip scene", unmount, T, tab-hide and resize all cancel; `syncShips` defers until the shot ends. Durations: `cinematic` 2600ms, `balanced` 1050ms (documented skippable exception in MOTION.md).

Verified on the private-sandbox production build: all four routes (`port`, `mobile-port`, `mobile-wreck`, `wreck`) passed; desktop and phone films in `.screens/daytona/harbor-final/` (`port.mp4`, `mobile-wreck.mp4`). Two real bugs found and fixed by trace: a sub-pixel order-tray reflow killed the shot via the resize observer (`fitCamera` now tolerates <1px deltas), and a synthesized click missed the skip button on touch (`onPointerUp` + `touch-manipulation`). `container-type: size` on the harbor root reported zero height — dropped for `@media (orientation: …)`, cqw→vw, cqh→dvh.

## Fleet + living roadstead pass

The painted ship family is now one shared, hand-modeled fleet (`src/components/chart/fleetRig.ts`): lofted walnut hulls with strakes, painted gunwale and gunport rows, quarterdeck, cabin windows, lofted/cambered sails with seams and faction stripe, and mast pennants (blue swallowtail / vermilion point). Rig is a separate group so the sail plan can tumble on a sink. Every token is ≤~10 draw calls of vertex-coloured batched geometry — the chart builds its tokens from the same factory as the harbor hero.

The harbor title upgrades the poster into a real Three.js roadstead (`harborWorld.ts` + `harborWater.ts`): golden-hour sky dome, shader water with swell/glints/shallow caustics, the flagship `frigate` at anchor as the hero, a headland with village, striped lighthouse (turning beam), palms, docks, a distant sloop crossing and wheeling gulls. The SVG poster still ships first paint and remains the reduced-motion / no-GL fallback; the world only claims the stage once its first good frame lands (`data-ready`), pauses on menu/hidden and renders a single frame while paused.

Deaths read better: targets heel with ≤20% shrink and sink fully via the deeper drop, the rig folds into the hull, splinters burst and drift as flotsam, and a taller spray crest crowns the hit; the firing ship holds a broadside yaw instead of bow-on.

Settlement flourishes (`src/components/chart/settlementFx.ts`): one ~900ms decorative beat, driven solely by the confirmed receipt's round 2→3 transition — blue pennant + gold beacon on an owned Blackwater port pay, chest + coin cascade on wreck salvage, drooped vermilion signal + outward rings on a denied take. `data-settlement` is set only during the beat for the harness; nothing reads hidden intel, locks input or moves the camera.

### Roadstead verification

The private Daytona production preview passed the four Blackwater paths. Local evidence: `.screens/daytona/roadstead2/{port,mobile-wreck,wreck,mobile-port}.json`. Canonical port won 30-28 and wreck lost 26-28; on the 2026-12-21 fixture port drew 28-28 and wreck won 36-28. The two intercepted paths showed the denial signal, never a reward. A consumed wreck is already water at settlement; the visible sloop at the known wreck coordinate plus the actual salvage receipt is what matters.

After the last masthead attachment adjustment the production build and both filmed routes passed again. `.screens/daytona/mast/` holds the final local films, captures, logs and `review.mjs`. Run `OUT=/tmp/qa/out node review.mjs port` (also `mobile-wreck`, `wreck`, `mobile-port`) from the separate browser QA workspace with Playwright, `@sparticuz/chromium` and `@ffmpeg-installer/ffmpeg` against `pnpm start -p 3221`. The harness checks chart projection against the real WebGL matrix, all 100 cell centers, no early settlement and one correct beat followed by cleanup. It samples the central image band (>8 quantized colors, luminance deviation >4 and dominant share <98%) rather than comparing moving waves pixel for pixel. Still frames are for human comparison, not golden snapshots.

The first filmed harbor frames sampled 39 draws / 26,212 triangles at 1366x768 and 30 / 26,024 at 390x844. The desktop opening chart used 55 / 9,422. The harbor targets 30 fps with a 1.5 DPR and 1.85 MP ceiling, batched prop geometry, shader water and no shadow maps or reflection pass. These are software-renderer draw counts, not hardware frame-rate measurements. Physical-device thermal, touch and audio checks remain open.

## Storm front

When the game confirms a storm, the forecast updates immediately. The visual sweep waits for any broadside closeup to end, then crosses the strategic chart from upper left to lower right over 2400ms. Ships heel and sails fill as the gust reaches each berth. The existing sea shader draws the shadow, rain and spray without extra textures or a second pass. The grid stays live. Tactical and reduced-motion views skip the sweep; the flat chart retains the income cue.

At the Blackwater route choice, the prompt compares the previous receipt's `portRate` with `portGold(globalWeather)`. The change from 8g to 2g is per port per round, not the total return shown on each route. Previewing a route replaces the cue with that route's potential and blocked returns. Blackwater is scripted practice, not evidence of live VRF fulfillment.

### Daytona verification

TypeScript, the production build, all 45 design checks and 17 focused Blackwater and storm tests passed. All four routes passed on the first storm build (`.screens/daytona/storm/`), including preview and cancellation during the sweep, tactical and reduced motion, and the no-WebGL fallback. After refining the spray and whitecaps, the desktop port and mobile wreck recordings passed again on production build `lFAveOCWuTgu8lnvC-mvl` (`.screens/daytona/squall/`).

The extended `review.mjs` harness uses the same commands as Roadstead. It records actual `uFront` values sent to WebGL, checks that progress starts after the shot and never reverses or replays at settlement, and verifies the visible and screen-reader rate messages. For mid-sweep stills see `port-return-from-balanced.png` and `mobile-wreck-front.png`; screenshot latency can put the desktop `port-front.png` near the end of the sweep. The recordings use a real-time browser and emulated phone viewport, not a physical device.
