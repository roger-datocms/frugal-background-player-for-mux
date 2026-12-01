# Quality stops at 1080p by default

Superseded on 2026-12-01 by [Quality goes up to 2160p by default](2026-12-01-quality-goes-up-to-2160p-by-default.md).

## Context

DatoCMS bills streaming time by the seconds Mux delivers. It counts every second above 1080p three times. Up to
1080p, quality changes the megabytes a visitor downloads, but not the billed seconds.

The element picks the smallest rendition that fills its box at the screen's pixel density, capped at 2×. A full-width
hero on a 2× screen needs about 3840 device pixels, so an uncapped element loads 2160p there.

## Decision

Cap quality at `1080p` unless the page sets `max-resolution`. `max-resolution="2160p"` lifts the cap: it is Mux's
highest tier.

## Rejected options

- **No cap, or 2160p by default**: in the demo's 4K scenario, the element billed 104 s with a 2160p cap and 40 s at
  the default. Behind headings and overlays, a background loop rarely shows the difference.
- **A `none` value to lift the cap**: see [2026-11-11-leave-options-out-to-turn-them-off](2026-11-11-leave-options-out-to-turn-them-off.md).

## Consequences

- 4K sources play at 1080p unless the page opts in, and the README warns about the 3× billing.
- Changing the default changes customers' bills. Measure it with `npm run demo-video` before doing so.
