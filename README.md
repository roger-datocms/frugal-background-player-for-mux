# mux-smarter-background-video-player

`<smarter-background-video>` is a custom element for muted, looping, decorative videos hosted on [Mux](https://www.mux.com): hero backgrounds, section backgrounds, card loops.

It plays the same Mux streams as Mux Player, but it downloads far less of them. It loads a video only when the visitor is about to see it, buffers a few seconds instead of the whole video, and never downloads a loop twice.

It is one element with no framework code, so it works in plain HTML and every framework. The package also ships a component for React, Vue, Svelte and Astro ([Frameworks](#frameworks)).

This is an independent project. It is not made or endorsed by Mux.

## What it does

1. **Waits.** No player exists until the element is within two screens of the viewport. Until then, the page pays for one small poster image.
2. **Preloads one segment.** Near the viewport, it downloads the first ~5 seconds and pauses. The video starts at once when the visitor arrives.
3. **Plays only while visible.** It plays when half of it is on screen, and pauses when it isn't, or when the tab is hidden.
4. **Buffers little.** While playing, it keeps about 10 seconds ahead. Once paused, it stops as soon as 2 seconds are buffered.
5. **Matches the rendition to the box.** A 300-pixel card gets a 270p stream (360p on a 2× screen), not 1080p.
6. **Downloads a loop once.** It keeps the loop in memory and switches the network loader off when the loop is complete.
7. **Keeps a loop in one rendition.** It chooses the quality level once, from a free bandwidth estimate.
8. **Stays loaded.** A player that exists stays, paused, with what it downloaded. Coming back costs no new video. Only the browser evicts it.
9. **Respects the visitor.** With "reduce motion" or "save data" on, it shows the poster and loads no video.

## Measured

Streaming time billed, and megabytes downloaded, for the same public Mux videos. Mux Player 3.14.1 is configured as the DatoCMS components configure it (`preload="metadata"`), with the usual play-while-visible logic.

| Scenario | Mux Player 3.14.1 | `<smarter-background-video>` |
|---|---|---|
| A visitor watches a 62 s hero for 5 s, then scrolls on | 62 s billed (8.5 MB) | 15 s billed (0.7 MB) |
| A 62 s video sits five screens down; the visitor never scrolls | 5 s billed (0.3 MB) | 0 s billed (0 MB) |
| A 26 s loop plays for 80 s (three passes) | 53 s billed (15.9 MB) | 26 s billed (5.1 MB) |

**Billed** is the streaming time: the seconds of video that Mux delivers, watched or not. DatoCMS bills that time, and counts seconds above 1080p three times. The script adds up the duration of each segment the page fetched; nobody has compared it with Mux's own delivery report yet. Megabytes are what the visitor's connection carries; up to 1080p, a lower rendition saves megabytes, not streaming time.

**Safari.** There, Mux Player plays with Safari's own HLS player. In Safari 26.2 in the iOS Simulator, not throttled, medians of 5 runs: a visitor leaves the 62 s hero after 8 s, and 16 s later Mux Player holds 60 s of video, this element 15 s. A video three screens down starts 0.4 s after it scrolls into view with Mux Player, and at once with this element (`npm run demo-safari`).

**4K sources.** The element stops at 1080p unless `max-resolution` says otherwise, because DatoCMS counts seconds above 1080p three times. On a 1920×1080 page at 2× with a 4K source and a fast connection, Mux Player climbed to 2160p within seconds: 164 s billed after 30 s. With `max-resolution="2160p"`, this element reached 2160p too and billed 104 s. With the default, it billed 40 s. That 60 s loop at 2160p exceeds `max-loop-memory`, so it downloads again on each pass (`npm run demo-video -- --only fourKSame,fourK`).

Conditions: Chromium 153, 2× screen, 640 px wide element, browser cache disabled, 10 November 2026. Run `npm run compare` to repeat it.

With the browser cache on, Mux Player's repeat downloads of a loop often come from the cache. This element doesn't depend on that.

## Quick start

The package is not on npm yet. Install it from GitHub; it builds itself on install:

```sh
npm install github:roger-datocms/mux-smarter-background-video-player
```

```js
import 'mux-smarter-background-video-player';
```

```html
<smarter-background-video playback-id="YOUR_PLAYBACK_ID" style="width: 100%; aspect-ratio: 16 / 9"></smarter-background-video>
```

Or, in React (likewise from `/vue`, `/svelte` or `/astro`):

```jsx
import { SmarterBackgroundVideo } from 'mux-smarter-background-video-player/react';

<SmarterBackgroundVideo playbackId="YOUR_PLAYBACK_ID" style={{ width: '100%', aspectRatio: '16 / 9' }} />;
```

Without a bundler, run `npm run build` and host the `dist/standalone/` folder. It contains the element (18 KB, 7 KB gzipped) and hls.js as a separate file, which loads only when the first video comes near:

```html
<script type="module" src="/your/path/standalone/smarter-background-video.js"></script>
```

## Examples

A hero that is on screen at page load. `priority` creates the player at once and fetches the poster first:

```html
<section style="position: relative; height: 80vh">
  <smarter-background-video playback-id="…" priority style="position: absolute; inset: 0"></smarter-background-video>
  <h1 style="position: relative">Headline over the video</h1>
</section>
```

A card loop that uses only the first 10 seconds of a longer video:

```html
<smarter-background-video playback-id="…" clip-end="10" aspect-ratio="16/9"></smarter-background-video>
```

A blurred placeholder under the poster. Children show until the poster has loaded:

```html
<smarter-background-video playback-id="…" aspect-ratio="16/9">
  <img src="data:image/jpeg;base64,…" alt="" />
</smarter-background-video>
```

A pause button. Moving content that starts by itself needs one ([WCAG 2.2.2](https://www.w3.org/WAI/WCAG22/Understanding/pause-stop-hide.html)):

```html
<button onclick="document.querySelector('smarter-background-video').pause()">Pause background video</button>
```

## Sizing

Size the element with CSS, like an image. It fills its box with `object-fit: cover`.

- **With a height from your CSS** (`height`, `aspect-ratio`, or absolute positioning): it uses that.
- **Without one:** it takes its height from the `aspect-ratio` attribute at once, or else from the poster or video when they load. Set the attribute to avoid a layout shift.

## Attributes

| Attribute | Default | Meaning |
|---|---|---|
| `playback-id` | | Mux playback ID. Must be a public playback ID. |
| `src` | | Any HLS playlist URL, instead of `playback-id`. Clips and automatic posters need `playback-id`. |
| `priority` | off | The video is on screen at page load. Create the player at once, and fetch the poster eagerly. |
| `clip-start`, `clip-end` | whole video | Seconds of the original video to loop ([Mux instant clipping](https://www.mux.com/docs/guides/create-clips-from-your-videos)). |
| `max-resolution` | `1080p` | Highest rendition to play: `270p`, `360p`, `480p`, `540p`, `720p`, `1080p`, `1440p`, `2160p`, or `none`. The element's size usually picks a lower one. |
| `buffer` | `10` | Seconds to keep buffered ahead while playing. The result rounds up to whole segments. |
| `preload` | `segment` | `segment` preloads the first segment when near. `none` fetches only the playlist when near, and no video until the element is visible. |
| `mount-margin` | `200%` | How near the viewport the player is created: a percentage of the viewport, or pixels (`800px`). |
| `unload-margin` | `none` | Destroy the player this far from the viewport (`300%`, `2400px`), to free memory on pages with dozens of videos. Kept larger than `mount-margin`. By default a player stays. |
| `play-threshold` | `0.5` | Share of the element that must be visible to play. A tall element also plays when it fills that share of the viewport. |
| `aspect-ratio` | | `16/9`. Reserves the height before anything loads. |
| `poster` | first frame | A poster URL, or `none`. By default, Mux serves the first frame of the video (or clip). |
| `paused` | off | Hold the video on its current frame. |
| `no-loop` | off | Play once and stay on the last frame. |
| `reduced-motion` | `poster` | `play` plays even when the visitor prefers reduced motion. |
| `save-data` | `poster` | `play` plays even when the visitor asked to save data. |
| `max-loop-memory` | `64` | Megabytes. A larger loop is not kept whole in memory, so it downloads again as it loops. |
| `custom-domain` | `mux.com` | Your Mux custom domain. The element prefixes `stream.` and `image.`. |
| `debug` | off | Log each decision to the console. |

Boolean attributes accept `"false"` as off, because some frameworks write `paused="false"`.

## Properties, methods and events

| Member | Meaning |
|---|---|
| `state` | `idle`, `static`, `loading`, `paused`, `playing`, `blocked`, `ended` or `error`. |
| `video` | The inner `<video>` while a player exists, else `null`. |
| `stats` | `engine`, `bufferedAhead`, `segments`, `bytes`, `height`, `capHeight`, `isFullyBuffered`, `keepsLoop`, `initialEstimate`. `null` until the player's engine exists. |
| `play()`, `pause()` | Remove or set the `paused` attribute. |
| `statechange` event | `event.detail` is `{ state, previous }`. |
| `error` event | `event.detail.reason` says what failed. |

States:

- `idle`: no player exists. The element is far away, or has no source.
- `static`: the visitor prefers reduced motion or saving data. Only the poster shows.
- `loading`: a player is fetching its first frame, or is about to play.
- `paused`: ready, and waiting to be visible, or paused by the page. With `preload="none"`, the player also waits here before it has loaded any video.
- `playing`
- `blocked`: the browser refused autoplay, as iOS does in Low Power Mode. The next tap or key press starts it.
- `ended`: a `no-loop` video reached its end.
- `error`: playback failed. The poster stays. The element retries after 5 and 30 seconds, when the browser comes back online, and when the element comes near again.

## Styling

```css
smarter-background-video {
  --background-video-object-fit: cover;      /* or contain */
  --background-video-object-position: center;
  --background-video-fade-duration: 0.3s;    /* poster to video */
}
smarter-background-video::part(poster) { filter: brightness(0.8); }
smarter-background-video::part(video)  { filter: brightness(0.8); }
smarter-background-video:state(playing) { outline: 2px solid lime; }
```

## Frameworks

### Components

Each framework has its own entry point. Importing one registers the element, and pulls in no other framework's code.

| Framework | Import | Needs |
|---|---|---|
| React | `mux-smarter-background-video-player/react` | React 18 or 19 |
| Vue, Nuxt | `mux-smarter-background-video-player/vue` | Vue 3.3 or later |
| Svelte, SvelteKit | `mux-smarter-background-video-player/svelte` | Svelte 5 |
| Astro | `mux-smarter-background-video-player/astro` | Astro 4 or later |

Each component is named `SmarterBackgroundVideo`. Its props are the [attributes](#attributes) in camelCase: `playback-id` becomes `playbackId`, `no-loop` becomes `noLoop`. Boolean props take `true` and `false`; numbers can be numbers. Other props (`class`, `style`, `id`, `aria-*`) go to the element. Children go inside it, as the placeholder or as overlaid content.

The state callback runs once with the current state when the component mounts, with `previous: null`, then on every change. So a server-rendered component never misses a state.

**React.** The ref is the element, with `play()`, `pause()`, `state`, `video` and `stats`. The file is marked `'use client'`, so Next.js server components can render it too (without callbacks).

```jsx
import { SmarterBackgroundVideo } from 'mux-smarter-background-video-player/react';

const Hero = () => {
  const [isPaused, setIsPaused] = useState(false);
  return (
    <section>
      <SmarterBackgroundVideo playbackId="…" priority paused={isPaused} aspectRatio="16/9" onStateChange={({ state }) => console.log(state)}>
        <h1>Headline over the video</h1>
      </SmarterBackgroundVideo>
      <button onClick={() => setIsPaused(!isPaused)}>Pause background video</button>
    </section>
  );
};
```

**Vue and Nuxt.** No `isCustomElement` setting and no client plugin. A template ref exposes `element`.

```vue
<script setup>
import { ref } from 'vue';
import { SmarterBackgroundVideo } from 'mux-smarter-background-video-player/vue';

const isPaused = ref(false);
</script>

<template>
  <SmarterBackgroundVideo playback-id="…" priority :paused="isPaused" aspect-ratio="16/9" @state-change="({ state }) => console.log(state)" />
</template>
```

**Svelte.** Callbacks are lowercase, as Svelte 5's are. `bind:element` gives the element.

```svelte
<script>
  import { SmarterBackgroundVideo } from 'mux-smarter-background-video-player/svelte';

  let isPaused = $state(false);
</script>

<SmarterBackgroundVideo playbackId="…" priority paused={isPaused} aspectRatio="16/9" onstatechange={({ state }) => console.log(state)} />
```

**Astro.** The component renders the tag on the server and adds the script that registers it. Astro components have no client callbacks: add listeners in a `<script>`, as for any tag.

```astro
---
import { SmarterBackgroundVideo } from 'mux-smarter-background-video-player/astro';
---

<SmarterBackgroundVideo playbackId="…" priority aspectRatio="16/9" />
```

**TypeScript.** Each entry point exports the props type (`SmarterBackgroundVideoReactProps`, `SmarterBackgroundVideoSvelteProps`, or `SmarterBackgroundVideoProps` for all), `StateChangeDetail`, `PlayerState` and `SmarterBackgroundVideoElement`.

These components are for the alpha. They are meant to move into the DatoCMS libraries later (`react-datocms`, `vue-datocms`, `@datocms/svelte`, `@datocms/astro`).

### The tag

The tag works without a component. It takes only string and boolean attributes.

- **Svelte, Astro, plain HTML:** nothing to configure.
- **React:** attributes work in React 18 and 19. For events, add the listener through a ref (below). In React 18, write `class`, not `className`.
- **Vue:** tell the compiler it is a custom element: `compilerOptions.isCustomElement = (tag) => tag === 'smarter-background-video'`. In Nuxt, set it under `vue.compilerOptions` and import the package from a `.client` plugin.
- **Server-side rendering:** importing the package in Node is safe; it registers nothing there. The import that registers the element must also run in the browser. In Next.js, import it from a client component.
- **Hydration:** the element changes only its own shadow tree, never its children or attributes. Next.js, Nuxt and SvelteKit report no hydration mismatch.
- **Events after server rendering:** the element can change state before your listener exists. Read `element.state` once when you add the listener.

React 19 accepts `onstatechange={...}` on the tag, but only for tags it creates in the browser. On a server-rendered tag (Next.js), React 19.3 attaches that listener at the first re-render, so it misses earlier events ([react#35446](https://github.com/react/react/issues/35446)). A ref works in every case:

```jsx
const hero = useRef(null);
useEffect(() => {
  const element = hero.current;
  const onStateChange = (event) => setState(event.detail.state);
  setState(element.state);
  element.addEventListener('statechange', onStateChange);
  return () => element.removeEventListener('statechange', onStateChange);
}, []);

return <smarter-background-video ref={hero} playback-id="YOUR_PLAYBACK_ID" paused={isPaused} />;
```

- **TypeScript:** `SmarterBackgroundVideoElement` types the element. Call `defineSmarterBackgroundVideo('my-tag')` from `mux-smarter-background-video-player/element` to choose another tag name. The components always use the default tag.

### Tests

`npm run test:frameworks` builds a small app in each framework, installs this package into it as npm would, and checks it with Playwright in Chromium, Firefox and WebKit. Each framework app has the same page twice: once with the tag, once with the component. A plain HTML page checks the bare tag the same way. `FRAMEWORKS=next,astro npm run test:frameworks` runs some apps only; add `-- --project=chromium` for one browser.

| App | Versions tested | Result |
|---|---|---|
| Plain HTML | | All checks pass |
| Next.js, App Router | Next.js 16.4, React 19.3 | All checks pass, with the ref listener above |
| Nuxt | Nuxt 4.5, Vue 3.5 | All checks pass |
| SvelteKit | SvelteKit 3.1, Svelte 5.57 | All checks pass |
| Astro, with client-side navigation | Astro 7.4 | All checks pass |

Each page is checked for: server-rendered tags, playback after hydration, intact child content, a preload below the fold, a `statechange` listener, a bound `paused` attribute, no downloads after navigating away, playback after navigating back, a clean console, and no hydration mismatch on the dev server.

A separate smoke test renders the tag from React 18, React 19 and Vue 3 without a server.

## How it works

**Engine.** It plays HLS through [hls.js](https://github.com/video-dev/hls.js), using only documented hls.js options. hls.js runs wherever Media Source Extensions exist, including Safari on Macs and on iPhones from iOS 17.1 (through Apple's ManagedMediaSource). Elsewhere, the browser's own HLS player takes over.

**Lifecycle.** Two `IntersectionObserver`s decide everything: one for "near" (create the player), one for "visible" (play or pause). With `unload-margin`, a third one destroys the player when it is far. Moving the element in the DOM keeps its player and its buffer.

**Buffer.** hls.js normally buffers 30 seconds or 60 MB, whichever is longer. At web bitrates, 60 MB is the whole video. The element switches the 60 MB rule off. It targets 2 seconds before playback (which loads exactly one segment) and `buffer` seconds during playback.

**Preload queue.** Players that are near but off screen preload one at a time, nearest first. Several videos arriving together would otherwise split the connection, and none would be ready in time. A visible player never waits.

**Rendition.** The element allows the smallest rendition that fills its box at the screen's pixel density (counted up to 2×), within 15%. It re-evaluates when the box grows.

**One rendition per loop.** A quality switch inside a kept loop is expensive. hls.js repairs the loop by re-fetching the lower-quality part, and in Chromium a bug workaround in hls.js then discards the rest of the buffer too. So the element chooses once:

1. It takes a bandwidth estimate that costs no video bytes: what another player on the page measured, what a player on the previous page measured (`sessionStorage`), or what the browser reports (Chromium).
2. With an estimate, it starts at the matching rendition and never switches up inside the loop. It can still switch down if the connection degrades. Two exceptions: the element grows, or the loop is too large to keep (quality then follows the connection).
   - **Quick start.** When the video is on screen and the estimate is below 10 Mbit/s, the rendition may use at most 40% of it. A 5-second segment then arrives within 2 seconds. On "Fast 4G", a hero starts at 720p instead of 1080p, in 2.8 s instead of 4.4 s. An off-screen preload has time, so it takes the rendition the box needs.
3. Without one, it starts at the playlist's first rendition. If the first segment arrives fast and playback has not started, it restarts the preload at the better rendition. If playback has started, it switches up for the remaining segments.

**Loop.** hls.js normally drops video more than a set time behind the playhead; Mux Player sets that to 30 seconds. The element keeps the whole loop when it fits in `max-loop-memory`. When the loop is complete, it stops the hls.js loader, so no request can follow. If the browser evicts part of the buffer under memory pressure, playback stalls briefly and the loader restarts.

**Frozen playhead (WebKit).** Mux streams often start a few frames after zero. hls.js seeks over that gap, and when WebKit receives the seek before it decodes the first frame, the video can freeze: it reports playing, has the data, and never advances. In Playwright's WebKit, under load, this hit about one page in five. While a video plays, the element checks every second; if the playhead hasn't moved with data buffered ahead, it seeks to the same position, which unfreezes it.

**Poster.** The default poster is Mux's thumbnail of the exact frame the video starts on, sized for the box. The video fades in over it, so the switch is invisible.

## How it differs from Mux's own players

[Mux Background Video](https://www.mux.com/docs/guides/mux-background-video) is Mux's element for the same use case. This comparison reads its source at version 0.2.3 (April 2026) and Mux Player's at 3.14.1.

| | Mux Background Video 0.2.3 | Mux Player 3.14.1 | `<smarter-background-video>` |
|---|---|---|---|
| Mux assets it plays | Basic and Premium quality only. Plus assets use MPEG-TS segments, which it can't play. | All | All (tested with Plus assets) |
| JavaScript, gzipped | about 4 KB, own engine | about 320 KB | about 7 KB, plus hls.js (about 185 KB), loaded when a video comes near |
| Loads when | The element is on the page | The element is on the page | The element is near the viewport |
| Plays or pauses by visibility | No | No | Yes |
| Unloads when far away | No | No | On request (`unload-margin`) |
| Buffer ahead | 15 s | 30 s or 60 MB: the whole video, typically | 10 s (configurable) |
| Rendition | The first in the playlist, or the highest within `max-resolution`. Fixed. | Adaptive, capped to the player's size, never below 720p | Chosen once, for the element's size and the connection |
| Loop kept in memory | Until the browser's buffer is full | Last 30 s only | Whole loop, loader stopped |
| Clip to part of a video | No | Yes (`asset-start-time`, `asset-end-time`) | Yes (`clip-start`, `clip-end`) |
| Reduced motion, save data | No | No | Poster only |
| Mux Data analytics | Optional | Built in | No |
| Controls, captions, audio, DRM, live | Audio optional | Yes | No: decorative video only |

Choose Mux Background Video when your assets are Basic or Premium and the 4 KB size matters most. Choose Mux Player for video that people watch, with controls. Choose this element for decorative loops where download volume and start time matter.

If a page uses both this element and Mux Player through a bundler, both import the same `hls.js` package, so it ships once. That holds while their hls.js version ranges overlap (Mux Player 3.14 needs `~1.7.0`).

## Browser support

| Browser | Engine used | How it was tested |
|---|---|---|
| Chromium 153 | hls.js | 49 automated browser tests, plus 8 against real Mux streams |
| Firefox (Playwright build) | hls.js | The same tests |
| WebKit (Playwright build, macOS) | hls.js | The same tests |
| Chromium as a Pixel 7, WebKit as an iPhone 15 | hls.js | 5 tests with a phone's screen size, pixel density and touch input. These are desktop engines, not phones. |
| Safari 26.2, iOS Simulator (iPhone 16) | hls.js on ManagedMediaSource | `npm run test:safari -- --ios`: 9 checks pass. `safaridriver` opens a simulator window and takes the keyboard focus. |
| Safari 17.5, iOS Simulator (iPhone 13) | Native HLS | `npm run test:safari -- --ios --udid <id>`: 6 checks pass (plays, pauses, stays loaded, unloads on request); the 4 hls.js-only checks don't apply. That simulator's ManagedMediaSource reports no codecs. |
| Safari 27, macOS | hls.js | `npm run test:safari`: 9 checks pass. The window must be visible. |
| Firefox 159, macOS | hls.js | `npm run test:firefox`: 9 checks pass, headless |
| Chrome 133, Android 16 emulator (arm64, Play Store image) | hls.js | `npm run test:android`: 9 checks pass |
| Firefox 159, Android 16 emulator | hls.js | `npm run test:android -- --browser firefox`: 9 checks pass |
| Real iPhones and Android phones | | Not tested yet |

## Limits

- **Public playback IDs only.** Signed playback (tokens) and DRM are not supported.
- **No sound, controls, captions or live streams.** Use Mux Player for those.
- **Native HLS** (iPhones before iOS 17.1): the browser decides how much to buffer. The element still delays loading, limits the resolution and pauses.
- **Chromium, connection unknown, video playing at once:** the first segment can stay at a lower quality than the rest of the loop. Chromium normally reports its connection speed, so this is rare.
- **Iframes:** in a frame that scrolls its own content, the element measures its mount and unload margins from the frame's viewport. In a cross-origin frame as tall as its content, browsers ignore observer margins, so the player mounts and unloads at the edge of the viewport.
- **Content Security Policy:** allow `worker-src blob:` and `media-src blob:` for hls.js, and `connect-src` and `img-src` for `stream.mux.com`, `*.mux.com` and `image.mux.com`.
- **Battery:** on phones, hls.js converts MPEG-TS segments in JavaScript. The cost is not measured yet.
- **Billing:** Mux counts every second of video it delivers, watched or not, and DatoCMS bills that as streaming time. This element lowers what it delivers; it can't make an autoplaying video free.
- **Memory:** every player that was created stays until its element leaves the page; the browser alone decides when to evict its buffer. On a page with dozens of videos, set `unload-margin`. A destroyed player downloads its video again: the browser cache serves it only when Mux answers from the same CDN as before. In one test Mux switched CDN, and 15 seconds were billed twice.

## Development

```sh
npm install          # also builds dist/
npm test             # type check, unit tests, browser tests in Chromium, Firefox and WebKit, phone profiles
npm run test:mux     # browser tests against real Mux streams (needs the network)
npm run test:frameworks  # plain HTML, Next.js, Nuxt, SvelteKit and Astro apps (needs the network; installs each framework)
npm run test:safari  # real Safari on macOS; add `-- --ios` for the iOS Simulator
npm run test:firefox # real Firefox on macOS
npm run test:android # Chrome on a running Android emulator or device
npm run compare      # streaming time and megabytes, compared with Mux Player
npm run demo-video   # records a side-by-side video against Mux Player over "Fast 4G" (needs ffmpeg and the network)
npm run demo-safari  # measures both players in Safari in the iOS Simulator, with no window, for the video's Safari card
npm run demo-safari -- --platforms ios,macos  # also in desktop Safari, which opens a window for each run
npm run demo         # demo page with live figures
```

`test:mux`, `test:frameworks` and the real-browser runs play videos from a DatoCMS test project (`test/videos.ts`), copied from www.datocms.com, so test runs add no streaming to the website's videos.

The browser tests play HLS streams that `scripts/make-fixtures.sh` generates with ffmpeg on first run: MPEG-TS and fragmented MP4, landscape and portrait, 3 to 30 seconds.

`npm run test:safari` drives the real browser through `safaridriver`. Run `sudo safaridriver --enable` once, and allow remote automation in Safari's Developer settings. The iOS run needs Xcode with an iOS Simulator runtime. `npm run test:firefox` needs Firefox and `geckodriver`. `npm run test:android` needs a device in `adb devices` and a `chromedriver` of that device's Chrome version, on the PATH or in `$CHROMEDRIVER`; Add `-- --browser firefox` for Firefox for Android, which needs `geckodriver`; the run starts Firefox with Mozilla's `performancetest` flag to skip its welcome screen. `test/browsers/run.mjs` lists every option.
