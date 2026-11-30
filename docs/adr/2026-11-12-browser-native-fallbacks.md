# Failed engines fall back to the browser's own players; `debug` only adds information

Amended 2026-11-25: hls.js is now the only streaming engine ([decision](2026-11-25-hls-js-is-the-only-engine-bundled-with-the-element.md)), so
the micro engine's mentions below are history.

Amended 2026-11-24: `hide-error-message` turns the message on the element off. It shows by default. The `error`
and `debug` events fire either way.

## Context

The 2026-11-11 decision gave each element one engine for good. A failure showed as an error on the element, so
alpha testers would see it. That left visitors with a poster and an error, even where the browser could play the
video itself. It also made `debug` the only way to see failures quietly: with the error box on for everyone, a page
had no middle ground.

Every DatoCMS video has MP4 files: DatoCMS creates Mux assets with `mp4_support: "standard"`. Mux then makes `low.mp4` always, and `medium.mp4` and
`high.mp4` when the source is large enough. Of the six test videos, five had `low` and `medium`, four had `high` (at
1080p, even for 4K sources). Mux's own test video, created outside DatoCMS, had none. Mux's newer static rendition
names (`highest.mp4`, `capped-1080p.mp4`) returned 404 on all six.

## Decision

1. **An engine that fails hands over to the browser's own players**, in this order:
   1. Native HLS, where the browser plays HLS itself (Safari; Chrome where it has native HLS).
   2. The Mux MP4 file for the element's size, stepping down from `high` to `medium` to `low` on a 404. Only for
      Mux playback IDs without clipping: an HLS URL has no MP4 file, and an MP4 file holds the whole asset.
   3. The poster, with the reason on it (`::part(error)`). A video that never plays is a failure visitors and site
      owners must not mistake for a still image.
2. **No engine depends on another.** hls.js and micro never stand in for each other. The fallbacks need no
   streaming code: a `<video>` with `src`. The controller, not an engine, walks the list.
3. **`debug` changes nothing about playback; it only adds information.** With it, the element logs to the console,
   shows the reason on the element at every fallback (while the fallback plays), and fires a `debug` event
   (`{ type: 'fallback' | 'failure', reason, engine, nextEngine }`) for the page's own error reporting.
4. **Blocked autoplay shows a play button** (`::part(play)`). Before, a blocked video showed only its poster, and
   nothing told visitors there was a video to start. Any tap still starts it.
5. After a total failure, the element's retries (after 5 s and 30 s, on reconnect, on scrolling back) start again
   from its own engine. A fallback that plays stays for the element's lifetime, until its source or engine changes.

## Rejected options

- **Fall back from micro to hls.js, or back**: the fallback chain of the first spike. It makes one streaming engine
  depend on another and loads both.
- **Show the error box only with `debug`**: then a total failure looks like a still image to everyone else.
- **Change behavior with `debug`** (no fallback, error at once): testers would then test something visitors never
  get.
- **Native `controls` for blocked autoplay**: a seek bar, volume and fullscreen on a background, styled differently
  in every browser.
- **Ask pages for the MP4 URL** (`mp4Url` in DatoCMS): the playback ID already gives it.

## Consequences

- A visitor whose engine fails sees the video anyway in most browsers, restarted from zero. With MP4, quality stays
  fixed and the browser decides how much to download, so it may download more than the element's buffer limits
  allow.
- Without `debug`, fallbacks are silent. The project ships no telemetry; pages that want to know set `debug` and
  forward the `debug` event.
- Mux videos without MP4 files (not created by DatoCMS) end at the poster and the error when no native HLS plays
  them.
- Tests cover each step: `test/e2e/engines.spec.ts` (native, with and without `debug`), `test/e2e/mux.spec.ts`
  (MP4 on a real Mux video), `test/e2e/controls.spec.ts` (the play button), `test/unit/engines.test.ts` (which MP4
  file).
