# Leaving an option out turns it off

## Context

Early versions used the string `none` on several attributes, with a different meaning each time.
`max-resolution="none"` lifted the cap, `unload-margin="none"` kept players loaded, and `poster="none"` hid the
poster. On `max-resolution`, `none` read like "no resolution".

## Decision

To keep a default, or to turn an option off, leave it out. No option takes a `none` value meaning "off".

- A feature that is on by default gets a boolean `no-…` attribute to turn it off, like `no-loop` and `no-poster`.
- An upper limit is lifted by its highest real value: `max-resolution="2160p"`.
- `preload="none"` stays. It names what the player fetches, and it matches `<video preload="none">`.

## Rejected options

- **Keep `none`**: one word with three meanings.
- **`infinity` or `unlimited`**: unusual as HTML attribute values, and unnecessary when a real highest value exists.

## Consequences

- An unknown value falls back to the default, so a leftover `max-resolution="none"` gives the default (`2160p` since 2026-12-01).
- New options must follow this rule. Above the parameters table, the README tells users to leave an option out to get
  its default.
