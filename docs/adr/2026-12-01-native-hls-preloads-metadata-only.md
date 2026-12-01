# The browser's own HLS player preloads metadata only

## Context

The native engine (`src/engines/native.ts`) plays through Safari's own HLS player. Visitors get it on iPhones before
iOS 17.1 (always), and in desktop Safari after a fatal hls.js error. At most about 0.3% of visitors, from public
iOS version and browser shares in November 2026.

hls.js preloads one segment for a video near the viewport, so it starts at once when scrolled to. The native engine
sets `preload="metadata"`, which shows no first frame ahead: the poster shows, and the video starts about 1.1 s
after it comes into view (4 Mbit/s). Measured on 2026-12-01 in Safari 27.2 (macOS) and the iOS simulators, with a
30 s loop below the fold:

| Option | Downloaded if never scrolled to | Start once in view |
| --- | --- | --- |
| `preload="metadata"` | nothing | ~1.1 s |
| `preload="auto"` (iOS ignores it) | the whole video, first segment 2 to 3 times | ~0.25 s |
| `auto`, then `metadata` after the first frame | the whole video | ~0.25 s |
| `play()`, then `pause()` | the whole video, first segment up to 4 times (macOS and iOS) | ~0.25 s |

## Decision

Roger's decision: the native engine keeps `preload="metadata"`. A native video below the fold stays `loading`, with
its poster, until it comes into view.

## Rejected options

- **`preload="auto"`, or a play-and-pause to show the first frame**: Safari then downloads the whole video for every
  player below the fold, also those nobody scrolls to. For a 30 s loop, 40 to 45 billed seconds against 5 s with
  hls.js, to save about a second on a fallback few visitors get.

## Consequences

- On the native engine, a video near the viewport doesn't reach `paused`; tests accept `loading` there
  (`waitForPreload` in `test/e2e/helpers.ts`).
- Revisit if the native engine becomes common (it shouldn't: hls.js runs on iOS 17.1 and later), or if Safari gets a
  way to load only the first frame.
