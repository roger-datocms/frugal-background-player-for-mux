# A kept loop converges once to the best proven quality

Supersedes [A loop stays in one rendition and in memory](2026-11-09-one-rendition-per-kept-loop.md).

## Context

Roger's goal (2026-11-25): each visitor gets the highest stable quality, at the lowest bill. Re-downloading a few
seconds once is worth it; stalls and repeated downloads are not. Up to 1080p, Mux bills seconds, whatever the quality.

The old rule kept a loop in its first rendition, so a loop that started low stayed low. Mux segments are cacheable
for a week: the browser's cache answers a repeat request, unbilled.

## Decision

The rule is Roger's; the details are my choices (Claude). Code: `src/engines/hlsjs.ts`, `src/engines/repair.ts`.

1. **First pass:** hls.js's ABR moves freely, both ways, under the size cap.
2. **Repair, once** (`planRepair`): when every segment is buffered, the target is the highest level in the loop,
   within the size cap, that the last three network downloads all sustain. A target whose playlist hls.js hasn't
   loaded falls back to the highest loaded level below it. Each segment below the target is downloaded into the
   browser's cache (with XHR, as hls.js does: WebKit never reuses a copy `fetch()` stored), then dropped from the
   buffer, so hls.js refills it from the cache. A segment playing or due within 1 s is never dropped. Then the
   loader stops.
3. **Chromium** drops frames where a segment is appended before one it already holds (crbug 336839131), so there
   everything from the first low segment on is dropped and refilled in order. Every segment in that range not at
   the target is cached first, above-target ones included. While the playhead is in the range, only the part behind
   its segment goes; the rest goes just after the wrap (`nextForwardFlush`). Firefox and Safari drop only the
   segment, 50 ms inside its edges.
4. **Cached downloads aren't measurements:** a segment counts as cached when this player already fetched its URL,
   when it arrives during the repair, when Resource Timing says so, or, where Mux hides that, when its first byte
   arrives within 10 ms (`CACHED_FIRST_BYTE_MS`). It never updates the shared estimate.
5. A blind off-screen preload still restarts at the better level before anything plays: one segment, no repair.

## Rejected options

- **Keep one rendition** (the old rule): stalls on a slowing connection; low quality for good after a slow start.
- **hls.js's `loopBackBufferFlush`**: re-fetches everything behind every up-switch; in Chromium, the whole loop.
- **Repair without prefetching:** hls.js loads only ahead of the playhead, so the wrap would stall on a download.
- **Keep Chromium's loop mixed:** most visitors use Chromium.

## Consequences

- A loop that started low costs its low segments once more, in billed seconds (5 s per segment on Mux).
- In Chromium, a segment above the target after a low one is downloaded again at the target: billed, and lower.
- The wrap pauses 10 to 100 ms once, when a repaired first segment is refilled (WebKit pauses ~100 ms at every wrap).
- An element that grows after the repair keeps its loop; no second repair.
- Tests: `test/unit/repair.test.ts`, `test/e2e/quality.spec.ts` (start low, slowdown, dip, cache), `loop.spec.ts`.
