# hls.js is the only streaming engine, bundled with the element

Supersedes [One engine per element; the micro engine is an opt-in experiment](2026-11-11-swappable-engines-and-micro-engine.md).

## Context

Two streaming engines played video: hls.js, loaded on demand when the first video came near, and our own micro
engine (`src/engines/micro/`, about 8 kB gzipped against hls.js's 185 kB), which a page opted into with an import.
Micro started a hero sooner on slow connections (0.3 s on Fast 4G, 1.2 s on Slow 4G,
`docs/reports/2026-11-11-micro-engine.md`). But every rule (quality, retries, eviction, repair) had to be built and
tested twice, and micro was the weaker engine where the product's goal is decided: it stalled 17 s when the
connection slowed (hls.js stepped down without stalling), failed on a 4K video in real Safari, and rested on
1,200 lines of our own stream conversion. A streaming engine is not our product.

## Decision

Roger's decision, 2026-11-25:

1. hls.js is the only streaming engine. The micro engine, its import, its tests and the `/micro` pages of the
   framework apps are gone. When hls.js fails, the browser's own players still follow
   ([browser-native fallbacks](2026-11-12-browser-native-fallbacks.md)).
2. hls.js is imported with the element, not loaded on demand. The ES module build keeps `hls.js` an external import,
   so the page's bundler includes it, once, also when the page uses Mux Player. The standalone build includes it.
3. We improve what we do with hls.js (configuration, public API, events). We don't fork or patch it.

## Rejected options

- **Keep micro as an opt-in**: two engines at parity cost every change twice, and developers get one more choice.
- **Keep loading hls.js on demand**: one more request, after the element runs, before the first segment can start.
  Its failure path ("could not be loaded") was one more thing to handle and test.
- **hls.js's light build** (117 kB): pages that also use Mux Player would ship hls.js twice.

## Consequences

- Every page with the element downloads hls.js with it (about 185 kB gzipped), also where no video comes near and
  where Safari on older iPhones plays native HLS.
- No dynamic `import()` is left, so engine creation is synchronous and no chunk can fail to load.
- Edge cases hls.js doesn't cover are handled around it, or accepted and written down.
