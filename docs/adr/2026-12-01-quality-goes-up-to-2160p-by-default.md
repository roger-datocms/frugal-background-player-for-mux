# Quality goes up to 2160p by default

Supersedes [Quality stops at 1080p by default](2026-11-09-quality-stops-at-1080p.md).

## Context

DatoCMS counts every streamed second above 1080p three times. The element used to stop at 1080p unless the page set
`max-resolution`, so a 4K video played in 4K only when both the DatoCMS project and the page opted in.

The element picks the smallest rendition that fills its box at the screen's pixel density (capped at 2×). A
full-width hero on a 2× screen about 1,500 CSS px wide needs 2160p; cards and phones stay at 1080p or below.

## Decision

Roger's decision, 2026-12-01: 4K is already opt-in in DatoCMS, so the player doesn't ask a second time. The default
`max-resolution` is `2160p`, Mux's highest tier. A page that wants to stop lower sets `max-resolution="1080p"`.

## Rejected options

- **Keep 1080p by default**: a double opt-in. Customers who chose 4K in DatoCMS would also have to find a player
  attribute before any visitor sees it.

## Consequences

- Visitors whose box needs more than 1080p get it, and those seconds bill three times. In the demo's 4K scenario,
  the element billed 104 s at 2160p against 40 s at 1080p (README).
- A 4K loop is larger: with the default loop memory of 128 MB (64 MB on iPhones, which never need 4K for their
  size), a 7.6 Mbit/s 2160p loop stays in memory up to about two minutes
  ([loop memory](2026-12-01-loops-up-to-64-mb-on-iphones-128-mb-elsewhere.md)).
- `test/e2e/mux.spec.ts` checks the 2160p playlist, the box-sized pick, and `max-resolution="1080p"`.
