# Loops are kept up to 64 MB on iPhones, 128 MB elsewhere

## Context

A loop is kept whole in memory, and its downloader stopped, when its estimated size (length × the bitrate of the
rendition the box allows) fits `max-loop-memory` (`src/options.ts`, `src/engines/hlsjs.ts`). Each browser caps how
much media one player may hold. Past that, it refuses more data or drops data it holds, and the loop downloads again.
With 4K on by default ([2160p](2026-12-01-quality-goes-up-to-2160p-by-default.md)), the old 64 MB default kept a
2160p loop only up to about a minute.

Measured on 2026-12-01 by appending the same 5 s fMP4 segment to a player's buffer until the browser refused or
dropped data (MB of appended file per player; four players on a page each reached the same amount):

| Browser | Video only | Video and audio in one buffer |
| --- | --- | --- |
| Chrome (desktop; Pixel 6, Pixel 9, Galaxy S21, S25; Samsung Internet) | 152 MB, then refuses | 99 MB |
| Firefox (desktop) | 135 MB, then refuses | 113 MB |
| Safari 27.2 (macOS) | 216 MB, then drops data | 220 MB |
| Safari on iPhone 13, 15, 17 Pro (iOS 18, 17, 26) and the iOS simulator | 75 MB, then drops data | 77 MB |

The limits come from the browsers' source: Chromium's 150 MiB video and 12 MiB audio per player
(`media/filters/source_buffer_platform.cc`), Firefox's `media.mediasource.eviction_threshold.video`, WebKit's per-
platform maximum. They differ from round numbers because the browser counts its own frame storage, not file bytes.

## Decision

Roger's rule: the default `max-loop-memory` is 64 MB on iPhones and 128 MB everywhere else. iPhones are recognised by
their user agent (`iPhone`, `iPod`). A page can still set `max-loop-memory`.

## Rejected options

- **One default for all**: 64 MB leaves desktops at half what they hold; 128 MB overflows iPhones.
- **A limit per browser, just under each measurement**: more precise, but more to maintain, and the values change
  between versions (Firefox raised its limit in 2022).
- **A gigabyte or more**: no browser holds that per player; past its limit the loop downloads again anyway.

## Consequences

- Kept up to about 2 minutes at 7.6 Mbit/s (a calm 2160p loop), 9 minutes at 1.8 Mbit/s (1080p); about 1 minute at
  7.6 Mbit/s on iPhones, which rarely need more than 1080p for their size.
- Firefox for Android and iPads (whose user agent says Mac) weren't measured; iPads get 128 MB.
- 128 MB sits under Chrome's 152 MB only because hls.js keeps audio in a separate buffer for most streams. If a
  browser refuses data, the loop downloads again on later passes. Revisit if that shows up in the field.
