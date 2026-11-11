# Players stay loaded once created

## Context

The element creates a player as it nears the viewport. Early versions also destroyed it when it moved far away, to
free memory. A destroyed player loses its buffer, so scrolling back downloads the video again. In one test, Mux
answered the second request from another CDN, so the browser cache missed and Mux billed 15 seconds twice.

## Decision

Keep every created player until its element leaves the page (commit `549dd6f`). The browser alone decides when to
evict its buffer. `unload-margin` stays as an opt-in for pages with dozens of videos.

## Rejected options

- **Unload by default, at a fixed distance**: it trades memory, which the browser manages, for billed seconds, which
  customers pay for.

## Consequences

- Memory grows with the number of players on a page. The README's Limits section points to `unload-margin`.
- Don't make unloading the default to fix memory use without measuring the extra billed seconds.
