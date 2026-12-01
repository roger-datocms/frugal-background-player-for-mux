# AGENTS.md

`<frugal-background-player>`: a custom element, plus React, Vue, Svelte and Astro components, for muted background loops
from Mux. Its goal is to make Mux deliver, and DatoCMS bill, as few seconds of video as possible.

## Before you change behaviour

1. Read the decisions in `docs/adr/`. Several defaults look wrong until you read why.
2. Keep commit messages, PRs and comments short. When a decision is costly to undo, surprising without context and a
   real trade-off, record it as an ADR in `docs/adr/`: `YYYY-MM-DD-slug.md`, with Context, Decision,
   Rejected options and Consequences, under 500 words.

## Commands

- `npm test`: typecheck, unit tests, and browser tests in Chromium, Firefox and WebKit. Offline.
- `npm run test:mux`: tests against real Mux streams. Needs the network.
- `npm run test:frameworks`: the Next.js, Nuxt, SvelteKit, Astro and plain HTML apps.
- Run `npm run build` first after changing `src/`. The unit tests import `dist/`, and `npm test` builds only before
  the browser tests.

## Engines

- hls.js is the only streaming engine, imported with the element (no lazy loading). Each engine in `src/engines/`
  implements `Engine` (`types.ts`) and registers in `engines/index.ts`. When hls.js fails, only the browser's own
  players follow (native HLS, then Mux's MP4 file).
- `debug` only adds information (console, error on the element, `debug` events). It never changes behavior.
- Shared buffering, quality and retry rules live in `engines/policy.ts`. Every engine must follow them.
- Run the browser suites against the browser's own player with `ENGINE=native --project webkit --project mobile-safari`
  (only WebKit has native HLS). Playwright's WebKit stops decoding video while the Mac's screen is locked.

## Rules

- Keep the `hls.js` range equal to Mux Player's (`~1.7.0`), so pages with both ship it once.
- Options: leaving one out gives the default or turns it off. No `none` values. Document each in the README's
  parameters table, with its type and default.
- Keep the README short.
- Borrowing code from hls.js or another library: keep its copyright notice in the file, say what you changed, and
  credit it in `NOTICE`. Reimplementing a browser workaround you only read about needs no notice, but credit it in a
  comment anyway.
