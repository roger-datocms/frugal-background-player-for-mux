# Micro engine spike: report

Branch `ts-engine`, 2026-11-11. Written for the decision: ship `engine="micro"` in the alpha, behind the flag, or not.

## Recommendation

**Ship it in the alpha behind `engine="micro"`. Keep hls.js the default.**

- It starts heroes sooner on slow connections and phones: up to 1.2 s, measured.
- It bills exactly what hls.js bills, in every scenario measured.
- It passes every automated test hls.js passes, strictly, without falling back.
- Anything it can't handle goes to hls.js, so the worst case on a supported page is today's behaviour.
- It passes on six real phones (BrowserStack): iPhones on iOS 17 and 26, four Android phones from Android 11 to 15.
  An iPhone on iOS 16 falls back to native HLS and plays.
- It has not met real traffic yet: other encoders, odd assets, browsers we didn't list. That is the reason it stays
  opt-in.

Make it the default only after some alpha use without incidents.

## What was built

1. **Swappable engines** (`src/engines/`). Each engine implements one `Engine` interface. A registry tries them in a
   chain: the page's choice first, then hls.js, then the browser's own HLS player. The controller no longer knows
   any engine by name. Shared buffering and quality constants live in `engines/policy.ts`.
2. **The micro engine** (`src/engines/micro/`, 7.1 kB gzipped):
   - `playlist.ts`: parses the playlists. Rejects live streams, encryption, byte ranges and discontinuities.
   - `remux.ts`: rewraps MPEG-TS H.264 into fragmented MP4, video only. It moves bytes and decodes nothing.
   - `mp4.ts`: writes and reads MP4 boxes.
   - `index.ts`: feeds Media Source Extensions (ManagedMediaSource on iOS) by the same policy as the hls.js engine.
     fMP4 streams (Mux Basic and Premium) pass through untouched.
3. **Engine-agnostic tests.** `ENGINE=micro` (or `hls.js`, `native`) makes every element in every suite use that
   engine, strictly. A test that would pass only through fallback fails instead.

Decisions are recorded in `docs/adr/2026-11-11-swappable-engines-and-micro-engine.md`.

## Measured benefit

**Time to first frame** (`npm run measure-start`): Chromium, phone-sized page at 2×, 4× CPU slowdown, cache off,
JavaScript gzipped as production hosts serve it. Medians of 9 runs, engines alternating.

| Network | hls.js | micro | Difference |
|---|---|---|---|
| Fast 4G (9 Mbit/s, 60 ms) | 1.61 s | 1.28 s | −0.33 s (−21%) |
| Slow 4G (1.6 Mbit/s, 150 ms) | 3.13 s | 1.93 s | −1.20 s (−38%) |

**Script, gzipped** (measured on the builds):

| | Before any video mounts | With the engine |
|---|---|---|
| `main` today | 7.9 kB | 192.6 kB |
| This branch, default (hls.js) | 5.6 kB | 193.8 kB |
| This branch, `engine="micro"` | 5.6 kB | 14.0 kB |

The default build grows by 1.2 kB from code splitting. Pages load 2.3 kB less before any video mounts.

**Billing parity** (`node scripts/compare.mjs --engines`, Chromium, real Mux streams):

| Scenario | Mux Player | hls.js engine | micro engine |
|---|---|---|---|
| 62 s hero, visitor scrolls on after 5 s | 62 s billed, 8.5 MB | 15 s, 0.7 MB | 15 s, 0.7 MB |
| 62 s video five screens down, never reached | 5 s, 0.3 MB | 0 s, 0 MB | 0 s, 0 MB |
| 26 s loop played for 80 s | 58 s, 16.7 MB | 26 s, 5.1 MB | 26 s, 5.1 MB |

## Testing

All runs used the micro engine strictly, unless noted.

| Check | Result |
|---|---|
| Offline browser suite: Chromium, Firefox, WebKit, two phone profiles | 178 of 178 |
| Real Mux streams (DatoCMS Plus videos, and Mux's fMP4 test video) | 30 of 30 |
| Unit tests (parser, remuxer on fixtures against ffprobe and ffmpeg, engine chain) | 44 of 44 |
| Framework apps: Next.js, Nuxt, SvelteKit, Astro, plain HTML; three browsers | all pass |
| `npm run check:remux`: 22 renditions of the 5 DatoCMS test videos, 4K included | frame counts match ffprobe in every segment; ffmpeg decodes all cleanly |
| Real Firefox 160, macOS | all checks pass |
| Safari, iOS 26.2 simulator (ManagedMediaSource) | all checks pass |
| Safari 27, macOS | all passed before the review fixes; the re-run hit a locked screen (see below) |
| Safari, iOS 17.5 simulator, with fallback | micro declines, the video plays through native HLS |
| Real phones on BrowserStack, strict: iPhone 17 Pro (iOS 26), iPhone 15 (iOS 17.5), Galaxy S24 (Android 14), Pixel 9 (Android 15), Galaxy S21 (Android 11), Pixel 6 (Android 12) | all 11 checks pass on each: preload, play and pause, buffer limit, a DatoCMS video kept in memory with no second download, holes, a 45 s loop too big to keep wrapping with at most two downloads per segment, no errors |
| Real iPhone 14 (iOS 16), with fallback | no Media Source Extensions: micro declines, native HLS plays everything without an error |
| 10-minute soak, 4 real DatoCMS loops at once, Chromium, Firefox and WebKit | 25 requests in each, one per segment, all within 51 s; no freeze; no error. hls.js: identical |
| The default hls.js engine, same suites | all pass |

The offline suite includes 15 new robustness tests (`test/e2e/robustness.spec.ts`), which every engine must pass. Four of
the five fail on the micro engine before the review fixes, so they guard real bugs.

## Bugs found on the way, all fixed

Most were found by testing against real data, and the rest by an adversarial review from Fable. Each now has a test.

1. **Endless downloads of one segment** when an fMP4 segment ended 0.06 s before its playlist boundary. Found in a
   probe on Mux's fMP4 test video: thousands of requests in seconds, served from cache.
2. **Dropped frames** where Mux splits a frame across two transport-stream packets. Found by `check:remux`.
3. **Gaps between segments**, from placing segments by the playlist's rounded durations. The engine now keeps the
   encoder's own clock.
4. **A WebKit stall at the loop wrap**, wrongly read as eviction, re-downloaded the whole loop.
5. **From Fable's review:**
   - A loop too big to keep and longer than 30 s downloaded segment 0 without end.
   - `no-loop` videos longer than 30 s never ended.
   - Retries fired four times a second instead of after their delays.
   - A server error or a cut connection fell back to hls.js, which downloaded everything again.
   - Small holes between segments froze Chromium and WebKit.

All were fixed with Fable's tested patch and covered by tests.

Bug 1 matters most for the decision. Our own engine can make us bill seconds again, in ways hls.js has long fixed.
Three guards now stand against it:
- A segment already in the buffer is never requested.
- A circuit breaker falls back to hls.js after a third download of one segment within 10 s.
- The robustness tests count requests per segment.

## Not tested, and known risks

- **Untested browsers**: Windows and Edge, Samsung Internet, Firefox for Android. The Android phones ran Chrome 152.
- **Startup on real phones** was not measured: real devices keep their cache between sessions. The local figures use a
  4× CPU slowdown instead.
- **Safari on macOS after the review fixes**: the screen locked, and Safari pauses video in hidden windows. Re-run
  `node test/browsers/run.mjs --engine micro` with the screen on.
- **Other encoders**: the remuxer handles Mux's H.264 and ffmpeg's. Anything outside that shape falls back: a stream
  without access unit delimiters and with misaligned packets, or a frame count that doesn't match its timestamps.
- **What hls.js knows and we don't**: years of browser workarounds. We cover the ones this narrow case hits, found by
  tests. Others will surface in use.
- **Mux instant clips** snap to whole segments for both engines, so the first frame can differ from the poster.
  It's not new; it's worth a separate fix.

## Reproduce

```sh
npm run build
ENGINE=micro npx playwright test                 # every browser suite, micro engine, strict
npx vitest run                                   # unit tests
npm run check:remux                              # remuxer against real Mux streams
npm run measure-start                            # time to first frame per engine
node scripts/compare.mjs --engines               # billed seconds per engine
npx tsx scripts/soak.mjs --engine micro          # 10-minute soak
node test/browsers/run.mjs --engine micro        # real Safari (screen on); add --ios or --browser firefox
```

The real-phone run used `docs/reports/micro-engine-devices.mjs` with a BrowserStack helper
(BrowserStack). BrowserStack keeps each session's video.
