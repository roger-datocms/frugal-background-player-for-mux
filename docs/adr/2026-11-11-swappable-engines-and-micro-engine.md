# One engine per element; the micro engine is an opt-in experiment

Superseded on 2026-11-25 by [hls.js is the only streaming engine, bundled with the element](2026-11-25-hls-js-is-the-only-engine-bundled-with-the-element.md).

Amended 2026-11-12: a failed engine now falls back to the browser's own players, never to another streaming engine.
See `2026-11-12-browser-native-fallbacks.md`.

Amended 2026-11-24: the engine is chosen by one import, for the whole page. `import '…/micro-playback-engine'` next to the element's
import makes every element use the micro engine, which then ships in the page's own bundle; without it, every element
uses hls.js. The `engine` attribute is gone: a per-element choice on top of the import was one switch too many. Only
the test suites can still force an engine (`ENGINE`). Where this text says "the page names it with `engine`", read
"the page imports it".

Amended 2026-11-24: an import that runs after players exist (a framework may load it later than the element's)
moves the players that chose hls.js to the micro engine. Without this, the engine depended on load order.

## Context

The element played every stream through hls.js: 185 kB gzipped, loaded when the first video comes near. Most of it
serves features a muted background loop never uses: captions, DRM, ad insertion, alternate audio, live streams.

Mux Background Video plays fMP4 in 4 kB, but refuses MPEG-TS, so it can't play DatoCMS videos (Mux Plus). Research
and a prototype (2026-11-11) showed that a remuxer from MPEG-TS to fMP4 for Mux's H.264 streams fits in about 3 kB.
hls.js's own TS demuxer and MP4 remuxer come to about 20 kB when imported alone.

The engine was also wired into the controller, so no other engine could be used without editing it.

## Decision

1. Engines live behind one interface (`src/engines/`). The controller asks the registry for one engine, by name.
2. **An element uses one engine, for good.** The page names it with `engine`; without it, the element takes hls.js.
   Where Media Source Extensions are missing, hls.js and micro can't run, so the element takes the browser's own HLS
   player instead. That choice comes from what the browser supports, before anything plays. Engines never depend on
   each other, and no failure moves to another engine.
3. **Failures are visible.** An engine that can't play a stream reports why; the element fires `error` and, during
   the alpha, shows the reason on itself (`::part(error)`), so testers see it.
4. Where a stream needs a feature an engine lacks, we build the feature when it is reasonable. The micro engine
   gained discontinuities, holes of any size in the media, picture sizes from the SPS, and init segments that follow
   parameter-set changes this way.
5. The micro engine (`engine="micro"`, about 8 kB gzipped) plays video-on-demand H.264: MPEG-TS remuxed video-only,
   fMP4 passed through. It follows the hls.js engine's policy for kept loops (`engines/policy.ts`).
6. Every test suite runs against any engine with `ENGINE=<name>`.

The goal for the micro engine is to stand alone well enough to offer its MPEG-TS support to Mux Background Video.

## Rejected options

- **A fallback chain (micro, then hls.js, then native HLS)**: built first, then removed. It hid the micro engine's
  failures, and a fallback restarts the video from zero and downloads it again.
- **Fork Mux Background Video now**: its engine has no size cap, no bandwidth logic and no loader stop. The remuxer
  is the part to offer upstream, once it has proven itself here.
- **Import hls.js's TS demuxer and MP4 remuxer** (about 20 kB): internal files its `exports` don't publish.
- **mux.js's transmuxer** (about 20 kB), mediabunny (55 kB), mpegts.js (62 kB): none comes near 3 kB.
- **Let the browser demux MPEG-TS itself**: Chrome and WebKit accept `video/mp2t` in MSE, Firefox refuses it, and
  WebKit stalled at the loop wrap.
- **Make the micro engine the default now**: it has not met real traffic yet.

## Consequences

- With `engine="micro"`, a first visit shows a hero sooner where scripts are slow to load
  (`npm run measure-start`; figures in `docs/reports/2026-11-11-micro-engine.md`). Billed seconds match hls.js.
- `engine="micro"` means "micro wherever Media Source Extensions exist". On iPhones before iOS 17.1 the element plays
  natively, as it does by default (decided 2026-11-12).
- We own the micro engine's browser quirks, which hls.js has collected fixes for over years. The regression tests in
  `test/e2e/robustness.spec.ts` came from an adversarial review; keep adding one per bug.
- Changes to the remuxer must pass `npm run check:remux` against real Mux streams.
- Pages load 0.8 kB less before any video mounts, in two requests; the hls.js path costs 1.4 kB more in all.
- Making micro the default needs its own decision, after real-world use in the alpha.
