# Engines are swappable; the micro engine is an opt-in experiment

## Context

The element played every stream through hls.js: about 185 kB gzipped, loaded when the first video comes near. Most
of it serves features a muted background loop never uses: captions, DRM, ad insertion, alternate audio, live
streams. Converting MPEG-TS to fragmented MP4, which DatoCMS's Mux Plus videos need, is about 30 kB of it.

Mux Background Video plays fMP4 in 4 kB, but refuses MPEG-TS, so it can't play DatoCMS videos. Research and a
prototype (2026-11-11) showed that a TS-to-fMP4 remuxer for Mux's H.264 streams fits in about 2 kB.

The engine was also wired into the controller, so no other engine could be tried without editing it.

## Decision

1. Engines live behind a registry (`src/engines/`). Each implements one interface. The controller asks for the first
   engine in a chain that can play, and moves to the next one when an engine reports a failure it may not share.
2. The default chain stays hls.js, then the browser's own HLS player.
3. A new micro engine (`engine="micro"`, about 7 kB gzipped) goes first in the chain only when a page asks for it. It
   plays video-on-demand H.264 streams: MPEG-TS remuxed video-only, fMP4 passed through. It follows the same
   buffering and quality policy as the hls.js engine (`engines/policy.ts`). Anything else falls back to hls.js:
   live streams, encryption, discontinuities, other codecs, a requested separate audio track, a malformed segment.
4. Every test suite runs against any engine with `ENGINE=<name>`, strictly, without fallback.

## Rejected options

- **Fork Mux Background Video and add TS support**: its engine has no size cap, no bandwidth logic and no loader
  stop, and Mux refuses TS on purpose. We would rebuild most of ours inside it.
- **Import hls.js's own TS demuxer and MP4 remuxer**: about 20 kB, through internal files that its `exports` don't
  publish. Every hls.js upgrade could break it.
- **mux.js's transmuxer** (about 20 kB), mediabunny (55 kB), mpegts.js (62 kB): all handle every codec and edge case;
  none comes near 2 kB.
- **Let the browser demux MPEG-TS itself**: Chrome and WebKit accept `video/mp2t` in MSE, Firefox refuses it, and
  WebKit stalled at the loop wrap. It still needs the remuxer as a fallback.
- **Make the micro engine the default now**: it has not met real devices or real traffic yet.

## Consequences

- With `engine="micro"`, a hero on a phone shows its first frame 0.3 s sooner on Fast 4G and 1.2 s sooner on Slow 4G
  (`npm run measure-start`). Billed seconds match hls.js (`node scripts/compare.mjs --engines`).
- We own the micro engine's browser quirks, which hls.js has collected fixes for over years. The regression tests in
  `test/e2e/robustness.spec.ts` came from an adversarial review; keep adding one per bug.
- Changes to the remuxer must pass `npm run check:remux` against real Mux streams.
- The default build is 1.2 kB larger, from code splitting; the page loads 2.3 kB less before any video mounts.
- Making micro the default needs its own decision, after real-device tests and real-world use in the alpha.
