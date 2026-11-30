# A loop stays in one rendition and in memory

Superseded on 2026-11-25 by [A kept loop converges once to the best proven quality](2026-11-25-a-kept-loop-converges-once-to-the-best-proven-quality.md).

## Context

hls.js normally adapts quality as it plays: it switches renditions whenever its bandwidth estimate changes. A
background loop replays the same seconds forever. If the buffer keeps the whole loop, the element never needs to
download it again, and billing stops after the first pass.

A quality switch inside a kept loop breaks that. The new rendition replaces part of the buffer, so the loop now mixes
renditions. To keep one rendition, the element has to download those seconds again.

## Decision

Keep a loop whole in memory, in one rendition, and stop the loader once it is complete (`src/engine.ts`).

1. Settle the rendition after the first segment, from the size cap and the measured connection.
2. If a first segment downloaded blind turns out lower than the connection allows, and nothing has played yet,
   restart the preload at the better rendition.
3. After that, allow an upgrade only when the element grows and needs more pixels.
4. Keep the loop only when its estimated size fits `max-loop-memory` (64 MB by default). A larger loop plays like a
   normal stream and may follow the connection.

## Rejected options

- **Normal adaptive switching**: every upgrade re-downloads buffered seconds and adds billed time.
- **Rely on the browser cache for repeat passes**: browsers don't guarantee it, and Mux can switch CDN between
  requests. The element doesn't depend on it.

## Consequences

- A visitor whose connection improves mid-loop keeps the first rendition.
- Long or high-bitrate loops above `max-loop-memory` download again on each pass.
- Changes to hls.js's level handling (upgrades of the `~1.7.0` range) need the loop and quality tests to pass first.
