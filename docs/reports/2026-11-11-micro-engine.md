# Micro engine spike: report

The micro engine was removed on 2026-11-25 ([decision](../adr/2026-11-25-hls-js-is-the-only-engine-bundled-with-the-element.md)). This report is kept as
the record of what it measured.

Branch `ts-engine`, 2026-11-11. Written for one decision: ship `engine="micro"` in the alpha behind the flag, or
not. The longer goal is an engine reliable enough to offer its MPEG-TS support to Mux Background Video.

## Recommendation

**Ship it in the alpha behind `engine="micro"`. Keep hls.js the default.**

- On a first visit, it shows a hero sooner where scripts load slowly: 0.3 s on Fast 4G and 1.2 s on Slow 4G,
  measured in desktop Chromium with a 4× CPU slowdown. It downloads 14.8 kB of script instead of 194 kB.
- It bills exactly what hls.js bills in the three scenarios measured.
- It passes every automated test hls.js passes: 214 browser tests, run against each engine.
- It passes on real phones (BrowserStack): Safari on iOS 17 and 26, Chrome on Android 11 to 15, Samsung Internet on
  Android 11 and 14, and Chrome on iOS 17 and 26, which uses the same web view as in-app browsers.
- It stands alone: it never hands a stream to hls.js. Since 2026-11-12, what it can't play falls back to the
  browser's own players (native HLS, then Mux's MP4 file), and `debug` shows each fallback on the element.
- It has not met real traffic yet: other encoders, odd assets, browsers we haven't run. That is why it stays opt-in.

Before shipping, decide the open questions at the end. Make it the default only after alpha use without incidents.

## What was built

1. **One engine per element** (`src/engines/`). Each engine implements one `Engine` interface. The element uses the
   engine its `engine` attribute names, or by default hls.js (native HLS where Media Source Extensions are missing).
   It never switches. Shared buffering and quality constants live in `engines/policy.ts`.
2. **Visible errors.** A total failure fires `error` and shows the reason on the poster (`::part(error)`). With
   `debug`, every fallback shows there too and fires a `debug` event (decided 2026-11-12, see
   `docs/adr/2026-11-12-browser-native-fallbacks.md`).
3. **The micro engine** (`src/engines/micro/`, 7.7 kB gzipped):
   - `playlist.ts`: parses the playlists. Rejects live streams, encryption and byte ranges. Keeps discontinuities.
   - `remux.ts` and `sps.ts`: rewrap MPEG-TS H.264 into fragmented MP4, video only, and read the picture size from
     the SPS. They move bytes and decode nothing. 2.8 kB gzipped.
   - `mp4.ts`: writes and reads MP4 boxes.
   - `index.ts`: feeds Media Source Extensions, preferring ManagedMediaSource wherever it exists. fMP4 streams (Mux
     Basic and Premium) pass through.
4. **Engine-agnostic tests.** `ENGINE=micro` (or `hls.js`, `native`) makes every element in every suite use that
   engine.

Decisions are recorded in `docs/adr/2026-11-11-swappable-engines-and-micro-engine.md`.

## Measured benefit

**Time to first frame** (`npm run measure-start -- --runs 9`): desktop Chromium, phone-sized page at 2×, emulated
network, 4× CPU slowdown, cache off, JavaScript gzipped as production hosts serve it. Medians of 9 runs, engines
alternating. Both engines fetch the same first segment, so the gap is the cost of the script.

| Network | hls.js | micro | Difference |
|---|---|---|---|
| Fast 4G (9 Mbit/s, 60 ms) | 1.58 s | 1.28 s | −0.30 s (−19%) |
| Slow 4G (1.6 Mbit/s, 150 ms) | 3.18 s | 1.98 s | −1.20 s (−38%) |

The runs disable the cache, so they show first visits. A cached hls.js narrows the gap on later visits. Real phones
were not measured: they keep their cache between sessions.

**Script, gzipped** (measured on the builds):

| | Before any video mounts | With the engine |
|---|---|---|
| `main` today | 7.9 kB, one file | 192.6 kB |
| This branch, default (hls.js) | 7.1 kB, two files | 194.0 kB |
| This branch, `engine="micro"` | 7.1 kB, two files | 14.8 kB |

**Billed seconds** (`node scripts/compare.mjs --engines`, Chromium, real Mux streams, one run each):

| Scenario | Mux Player | hls.js engine | micro engine |
|---|---|---|---|
| 62 s hero, visitor scrolls on after 5 s | 62 s billed, 8.5 MB | 15 s, 0.7 MB | 15 s, 0.7 MB |
| 62 s video five screens down, never reached | 5 s, 0.3 MB | 0 s, 0 MB | 0 s, 0 MB |
| 26 s loop played for 80 s | 53 s, 15.9 MB | 26 s, 5.1 MB | 26 s, 5.1 MB |

## Testing

| Check | Result |
|---|---|
| Browser suite, offline: Chromium, Firefox, WebKit, two phone profiles | 184 of 184, for each engine |
| Browser suite, real Mux streams (DatoCMS Plus videos, and Mux's fMP4 test video) | 30 of 30, for each engine |
| Unit tests (12 for the micro engine: parser, remuxer on fixtures against ffprobe and ffmpeg, SPS sizes) | 42 of 42 |
| Framework apps: Next.js, Nuxt, SvelteKit, Astro, plain HTML; three browsers; micro engine | all pass |
| `npm run check:remux`: 20 renditions of the 5 DatoCMS test videos, 4K included | frame counts and SPS sizes match in every segment; ffmpeg decodes all cleanly |
| Real phones on BrowserStack: iPhone 17 Pro (iOS 26), iPhone 15 (iOS 17.5), Galaxy S24 (Android 14), Pixel 9 (Android 15), Galaxy S21 (Android 11), Pixel 6 (Android 12) | 11 of 11 checks on each: preload, play and pause, buffer limit, a DatoCMS video kept with no second download, holes of 0.2 and 0.8 s, a 45 s loop too big to keep wrapping with at most two downloads per segment, no errors. Pixel 6 ran before the last changes |
| Real phones through WebDriver, 2026-11-12 build: Samsung Internet 30 on Galaxy S24 (Android 14) and Galaxy S21 (Android 11); Chrome on iPhone 17 Pro (iOS 26) and iPhone 15 (iOS 17) | 11 of 11 checks on each, the same as above |
| Real iPhone 14 (iOS 16), 2026-11-12 build | no Media Source Extensions: the element chooses native HLS and plays |
| Real Firefox 160, macOS; Safari, iOS 26.2 simulator | all checks pass; both ran before the last changes |
| 10-minute soak, 4 real DatoCMS loops at once: Chromium, Firefox, WebKit | 25 requests in each, one per segment, all within 51 s; no freeze; no error. hls.js in Chromium: identical. Ran before the last changes |

The robustness suite (`test/e2e/robustness.spec.ts`, 6 tests in three browsers) runs against every engine. Four of
its first five tests failed on the micro engine before the review fixes, so they guard real bugs.

The real-browser runs are smoke checks: one short loop for about a minute, plus the fixtures above. No robustness
test has run in real Safari on macOS yet (see open questions).

## Bugs found on the way, all fixed

1. **Endless downloads of one segment** when an fMP4 segment ended 0.06 s before its playlist boundary: thousands of
   requests in seconds, served from cache. Found in a probe on Mux's fMP4 test video; guarded by the `@mux` suite.
2. **Dropped frames** where Mux splits a frame across two transport-stream packets. Found by `check:remux`, which
   needs the network; the ffmpeg fixtures don't split frames that way.
3. **Gaps between segments**, from placing segments by the playlist's rounded durations. The engine now keeps the
   encoder's own clock.
4. **A WebKit stall at the loop wrap**, wrongly read as eviction, downloaded the whole loop again.
5. **From Fable's adversarial review:** a loop too big to keep and longer than 30 s downloaded segment 0 without end;
   `no-loop` videos longer than 30 s never ended; retries fired four times a second; a server error or a cut
   connection gave up instead of retrying; small holes froze Chromium and WebKit.
6. **From Fable's fact-check of this report:** a 0.8 s hole froze the video silently, with the state still `playing`.
   The engine now jumps holes of any size in the media, and a watchdog turns a frozen playhead into a visible error.

Guards against billing the same seconds twice:
- The engine never requests a segment its own index says is buffered.
- A breaker stops a third download of one segment, in one rendition, within 10 s, and reports an error.
- The robustness tests count requests per segment.

The breaker allows one extra download per loop pass. hls.js has the same exposure.

## Not tested, and known risks

- **Failures can still be silent in kinds we haven't met.** The watchdog covers a frozen playhead with data ahead.
  The project ships no telemetry, so alpha testers only see what shows on the element.
- **In-app browsers themselves** (Instagram, Facebook, TikTok): no automation reaches them. Chrome on iOS uses the
  same Apple web view and passes; Android in-app browsers use Android's WebView, which we haven't run.
- **Safari on macOS after the latest changes:** the screen was locked, and Safari pauses video in hidden windows.
  Rerun `node test/browsers/run.mjs --engine micro` with the screen on.
- **Other encoders:** the remuxer is proven on Mux's H.264 and ffmpeg's. It runs consistency checks rather than
  detecting every unusual shape. A stream that fails them shows an error.
- **Same policy, with one difference:** for loops too big to keep, hls.js adapts quality per segment; the micro
  engine keeps the rendition the first segment chose.
- **Mux instant clips** snap to whole segments for both engines, so the first frame can differ from the poster.

## Open questions for you

1. ~~**`engine="micro"` without Media Source Extensions**~~ Answered 2026-11-12: the element takes the browser's
   own HLS player there, chosen before playing, as the default does.
2. ~~**Samsung Internet and iOS in-app browsers**~~ Answered 2026-11-12: our BrowserStack helper now drives
   BrowserStack's WebDriver sessions (`launchWebDriver`). Samsung Internet and Chrome on iOS pass.
3. ~~**The error box**~~ Answered 2026-11-12: it shows on a total failure for everyone, and at every fallback with
   `debug`. `debug` adds information and never changes behavior.

## Reproduce

Start the test server first (`node test/server.mjs`) for `measure-start`, `soak.mjs` and the real-device script.

```sh
npm run build
ENGINE=micro npx playwright test                 # every browser suite, micro engine
npx vitest run                                   # unit tests
npm run check:remux                              # remuxer against real Mux streams
npm run measure-start -- --runs 9                # time to first frame per engine
node scripts/compare.mjs --engines               # billed seconds per engine
npx tsx scripts/soak.mjs --engine micro          # 10-minute soak
node test/browsers/run.mjs --engine micro        # real Safari (screen on); add --ios or --browser firefox
```

The real-phone runs used `docs/reports/micro-engine-devices.mjs` and a BrowserStack account (set `BROWSERSTACK_LIB`;
the script's header lists what that module must export). A target with `browser: 'samsung'` or `'chromium'` runs
through WebDriver. BrowserStack keeps each session's video.
