# A kept loop converges once to the best proven quality

Supersedes [A loop stays in one rendition and in memory](2026-11-09-one-rendition-per-kept-loop.md).

## Context

Roger's goal (2026-11-25): each visitor gets the highest stable quality, and the bill stays as low as possible.
Re-downloading a few seconds once is worth it; stalls and repeated downloads are not. Up to 1080p, billing counts
seconds, whatever the quality.

The old rule kept a loop in its first rendition, assuming any quality change re-downloads the loop. Measured, that
was wrong: hls.js steps down mid-loop with no re-download. It also blocked upgrades, so a loop that started low
stayed low. Mux segments are cacheable for a week, so the browser's cache usually answers a repeat request, unbilled.

## Decision

These details are my choices (Claude); the rule is Roger's.

1. **First pass:** hls.js's ABR moves freely, both ways, under the size cap (`src/engines/hlsjs.ts`).
2. **Repair, once:** when every segment is buffered, the target is the highest level in the loop, within the size
   cap, that the last three network downloads all sustain (`PROVEN_SAMPLES`, `UPGRADE_HEADROOM`). Each segment below it
   is downloaded into the browser's cache (with XHR, as hls.js does: WebKit never reuses a copy `fetch()` stored),
   then dropped from the buffer, so hls.js refills it from the cache in milliseconds. A segment playing or due within 1 s waits. Then the loader stops, as before.
3. **Browsers:** Firefox and Safari drop only the segment, 50 ms inside its edges. Chromium drops frames where a
   segment is appended before one it already holds (crbug 336839131) and skips them at every pass, so there
   everything from the segment on is dropped and refilled in order, mostly from the cache.
4. **Cached downloads aren't measurements:** a segment counts as from the cache when Resource Timing says so, or,
   where Mux hides that, when its first byte arrives within 10 ms (`CACHED_FIRST_BYTE_MS`). Such a segment never
   updates the shared estimate, and never proves a level.
5. A blind off-screen preload still restarts at the better level before anything plays: one segment, no repair.

## Rejected options

- **Keep one rendition** (the old rule): stalls on a slowing connection; low quality for good after a slow start.
- **hls.js's `loopBackBufferFlush`**: re-fetches everything behind every up-switch; in Chromium, the whole loop.
- **Repair without prefetching:** hls.js loads only ahead of the playhead, so a dropped first segment would stall
  the wrap for a full download.
- **Keep Chromium's loop mixed:** most visitors use Chromium.

## Consequences

- A loop that started low costs its low segments once more, in billed seconds (5 s per segment on Mux).
- In Chromium, the segments after a repaired one come back from the browser's cache (measured on real Mux). Without
  a cache, the rest of the loop downloads once more.
- The wrap pauses 10 to 100 ms once, when a repaired first segment is refilled (WebKit pauses ~100 ms at every wrap).
- An element that grows after the repair keeps its loop; no second repair.
- Tests: `test/e2e/quality.spec.ts` (start low, slowdown, dip, cache) and `test/e2e/loop.spec.ts`.
