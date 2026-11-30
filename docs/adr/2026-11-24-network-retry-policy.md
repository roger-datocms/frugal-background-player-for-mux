# Engines retry briefly before the first segment, and for a minute after it

## Context

When a request fails, an engine can retry it or report a failure, which hands the video to the browser's own players
(`2026-11-12-browser-native-fallbacks.md`). Mux Player retries for long: it has no other player to hand over to. A
handover here costs a second download of everything buffered, so mid-play it should be the last resort. But before
anything has loaded, a long wait keeps a visitor on the poster while native HLS or the MP4 file might have played (a
blocked request, a proxy). hls.js also retried a failed segment six times over half a minute before reporting it, and
the engine added its own retries on top: about two minutes before a fallback.

Mux answers HTTP 412 while it prepares a new video. An editor who publishes a page right after uploading got the
error box.

## Decision

One rule for every engine, `retryDelay` in `src/engines/policy.ts`:

1. Before the first media segment arrives: two retries (2 s, 6 s), then the engine fails and the fallbacks follow.
2. After it: Mux Player's backoff (1, 2, 4, 8, 16, 30 s). The connection has worked, so no other player would do
   better during an outage.
3. HTTP 412: Mux Player's delays (5 s, then five times 60 s), silently, with the poster showing.
4. Any other 4xx except 408 and 429: no retry. A wrong ID or an expired token won't fix itself.
5. The browser's `online` event retries at once and resets the count.
6. hls.js's own segment retries are cut to one (`fragLoadPolicy`), so the rule above decides, not hls.js.

## Rejected options

- **Mux Player's long backoff everywhere**: delays the fallbacks by a minute where they are the fix.
- **Short retries everywhere** (the previous behaviour): an eight-second outage mid-play cost a second download.
- **Keeping hls.js's six internal retries**: a slow path to the fallbacks.
- **`capLevelOnFPSDrop`**, which Mux Player sets: the loop's one repair
  ([convergence](2026-11-25-a-kept-loop-converges-once-to-the-best-proven-quality.md)) judges quality by download
  speed and would fetch the dropped rendition back. (Corrected 2026-11-25: the reason first given here, that any
  quality change re-downloads a kept loop, was wrong. hls.js steps down without re-downloading.)

## Consequences

- With one internal retry, hls.js tries fewer alternative renditions when a single one is broken.
- A video that never becomes ready shows the poster for five minutes before the error.
- `test/e2e/network.spec.ts` checks each rule. Native HLS hides request statuses, so none apply there.
