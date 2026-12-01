# The player does not report to Mux Data

## Context

Mux Data tracks playback quality and engagement. Mux Player and Mux Background Video both report to it through Mux's
SDK, `mux-embed`. We asked whether `<frugal-background-player>` should offer the same, as an option.

Research (2026-11-11, by a Fable agent) found it cheap to build. `mux-embed` has an hls.js hook:
`mux.monitor(video, { hlsjs, Hls, data: { env_key, … } })`. Mux Background Video wires it up in about 25 lines. Our
version would take 40 to 60 lines plus one test. `mux-embed` adds about 30 kB gzipped.

## Decision

Don't add Mux Data support for now. Add it only when a customer asks for it.

- **Little value:** Mux Data measures videos people watch. A muted background loop has no viewer intent, so its views
  mostly count page loads.
- **Distorted metrics:** each player counts as one view. A grid of eight cards makes eight short views per visit. These
  views drown the meaningful ones and use up view-based quotas. `unload-margin` and error retries add more.
- **Setup for every customer:** DatoCMS videos live in DatoCMS's Mux account. Mux would infer DatoCMS's environment from
  the stream URL, so each customer would need their own env key.
- **Against the project's goal:** the element exists to download less. A 30 kB SDK and a beacon stream work against
  that, even lazy-loaded and opt-in.
- **Alpha scope:** every option adds documentation, tests and support.

## Rejected options

- **Opt-in `mux-data-env-key` attribute, `mux-embed` as an optional peer dependency:** the design we would build. It
  stays the plan if a customer asks.
- **On by default:** it would report to DatoCMS's Mux environment and inflate everyone's view counts.

## Consequences

- The README comparison with Mux Background Video says "Sound, Mux Data: No". Keep it accurate.
- Customers who want playback metrics can listen to the `statechange` and `error` events and read the `stats` property,
  then send them to their own analytics.
- If we revisit this, start from the design above. Require an explicit env key, default to `disableCookies: true`, and
  document that each player counts as a view.
