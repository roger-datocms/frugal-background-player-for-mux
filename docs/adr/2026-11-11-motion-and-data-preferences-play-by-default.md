# Reduced motion and save data play by default

Amended 2026-11-24: the opt-ins are now the booleans `respect-reduced-motion` and `respect-save-data`. They replace
`reduced-motion="poster"` and `save-data="poster"`. How far to honour these preferences is each page's call.

## Context

Browsers report two visitor preferences: `prefers-reduced-motion` and the Save-Data hint. Until 2026-11-11, the
element honoured both by default. It showed only the poster and downloaded no video for those visitors.

DatoCMS customers use background videos as part of a page's design. They want the video to play for every visitor,
and they rarely add a way to stop it.

## Decision

Play for every visitor by default. `reduced-motion="poster"` and `save-data="poster"` restore the accessible
behaviour: the poster only, and no video download.

## Rejected options

- **Honour both preferences by default** (the old way): the more accessible choice, but customers would switch it off.
  A default that most pages override protects nobody.
- **A built-in pause button**: customers don't want one in their design. The README no longer suggests adding one.

## Consequences

- The default falls short of WCAG guidance on motion. Below the parameters table, the README recommends `poster` for
  better accessibility.
- The `static` state now appears only when a page opts in.
- Don't flip the default back without asking customers first.
