# Players hidden by CSS neither load nor play

## Context

A DatoCMS bandwidth report (2026-12-08) found a page with a hover preview: 17 looping clips stacked in one box, the
inactive layers under `opacity: 0` on a parent. All 17 downloaded in full and played; a visitor saw one. The site
used plain `<video>`, but our element would have done the same once the box came near: IntersectionObserver counts
`opacity: 0` and `visibility: hidden` as on screen, so each layer mounted, preloaded and played. For 3–11 s clips,
one preloaded segment is most of the clip, so gating playback alone saves little.

## Decision

1. A player with an ancestor under `display: none`, `opacity: 0` or `visibility: hidden`
   (`Element.checkVisibility` on its parent) doesn't mount and doesn't play (`src/visibility.ts`). The element's
   own opacity and visibility don't count, so a page can keep it transparent until `:state(playing)`.
   A player hidden while it waits for its preload turn gives the turn away.
2. Hiding a mounted player pauses it. It stays loaded ([players stay loaded](2026-11-10-players-stay-loaded.md)).
3. No event fires when CSS changes, so an element near the viewport is re-checked every 500 ms while the tab is
   visible, and on the next two frames after transition, animation, `pointerover` and `focusin` events. The
   check compares with what `update()` last applied, so a change it sees first is never missed.
4. Browsers without `checkVisibility` (Safari before 17.4) keep the previous behavior.

## Rejected options

- **Pause hidden layers but keep preloading them**: on a stack of short clips that is still every clip in full.
- **IntersectionObserver v2 (`trackVisibility`)**: Chromium only, and it treats any content painted over the
  element, such as a headline on a hero, as hiding it.
- **Detecting a layer covered by an opaque sibling**: no cheap, reliable way. The README asks pages to hide inactive
  layers with CSS, or set `paused` with `preload="none"` (`paused` alone still preloads a segment).
- **Counting the element's own opacity**: a page that fades the element in on `:state(playing)` would never start.
- **MutationObserver on ancestors' `class` and `style`**: misses stylesheet changes such as `:hover` rules.

## Consequences

- A revealed layer starts from its poster: its first segment downloads once it shows (about 0.3–1 s on a fast
  connection) instead of ahead of time.
- Elements near the viewport cost a style check every 500 ms; one shared timer serves all of them.
- A fade-in is usually noticed on its first frames; one driven by script, or after a `transition-delay`, at the
  next 500 ms check.
- A page that keeps a parent transparent until the video plays never starts it. The README says to style the
  element itself instead.
