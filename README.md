# roger-datocms/frugal-background-player-for-mux

[![npm](https://img.shields.io/npm/v/@datocms/frugal-background-player-for-mux)](https://www.npmjs.com/package/@datocms/frugal-background-player-for-mux)

> [!WARNING]
> This player is currently in public alpha testing and not yet recommended for production use. If it's helpful, please try it and report any issues you find.

This is an alternative, **unofficial** video player for [Mux](https://www.mux.com/) HLS videos built with one purpose for one specific use case only: It conserves billed usage seconds during autoplayed, looping background videos. Mux doesn't make or endorse this project.

## What does Frugal Background Player do?

It tries to conserve billed Mux usage seconds by intelligently:

* Limiting how much to buffer ahead (10 seconds by default, configurable; 2 secs while paused)
* Waiting to pre-buffer clips until they are ~2 viewports away
* Plays only while the clip is on-screen in an active tab. Pauses again once it's off-screen.
* Loads no video while CSS hides a parent (`display: none`, `opacity: 0`, `visibility: hidden`), as in a stack of hover previews
* Keeping a whole loop in memory (up to 128 MB by default, 64 MB on iPhones), so it's not re-downloaded on later passes (subject to browser memory management)
* Working around Chrome, Firefox and Safari quirks so loops stay in memory and play without stalls
* (For bandwidth conservation and UX) Limiting the max video resolution, up to 4K, to what would actually make sense in a given DOM container size, based on the device's DPR

## Compared to other players

The regular [Mux Player](https://github.com/muxinc/elements/tree/main/packages/mux-player) is great for long-form videos that visitors intentionally watch, but its buffering behaviors are tailored to that use case. Mux has their own [Background Player](https://github.com/muxinc/mux-background-video), similar in intent to this one, but ours goes a bit further.

| | (Ours) Frugal Background Player | Mux Player | Mux Background Player | hls.js |
| --- | --- | --- | --- | --- |
| Pre-buffering | One segment only. Only starts when element is ~2 viewports away. | Depends on `preload`:<br />`auto`: larger of 30 seconds or 60 MB worth; in Safari, the browser decides<br /><br />`metadata`: 1 sec [^pre] | At page load, on screen or not [^mbv] | Starts on attach: larger of 30 s or 60 MB worth [^api] |
| Playback start | Once half on screen, in a visible tab | Manual or when the page plays it [^idx] | Autoplay at load [^mbv] | When the page calls `play()` |
| Buffering after start | 10 seconds<br />(2 secs while paused) | hls.js default: 30 s, or 60 MB worth if longer (up to 600 s) [^idx] [^api] | 15 s, on-screen or off [^mbv] | 30 s, or 60 MB worth if longer (up to 600 s) [^api] |
| Playback auto-pause | Off screen and in hidden tabs | No [^idx] | No [^mbv] | No |
| Caching downloaded segments | Whole loop up to 128 MB (64 MB on iPhone); downloads stop | 30 s back buffer: longer loops download again [^idx] | Replays from memory [^mbv] | Keeps everything (`backBufferLength: Infinity`), keeps loading [^api] |
| Mux video quality levels (Basic, Premium: fMP4; Plus: MPEG-TS) | Basic, Plus, Premium | Basic, Plus, Premium [^hls] | Basic, Premium [^mbvgh]<br />No Plus support. Uses its own microengine. | Basic, Plus, Premium [^hls] |
| Automatic resolution selection | Smallest that fills the box × DPR, up to 2160p | hls.js by bandwidth, capped to player size; drops on frame loss [^idx] | Fixed: highest within `max-resolution` [^mbv] | By bandwidth; size cap off by default [^api] |
| Quality normalization based on dynamic connection speed | Once, after the first pass: low segments fetched again at the proven quality | No | One fixed rendition [^mbv] | No; re-fetches behind each up-switch on a loop [^adr] |

[^pre]: [playback-core `preload.ts`](https://github.com/muxinc/elements/blob/main/packages/playback-core/src/preload.ts)
[^idx]: [playback-core `index.ts`](https://github.com/muxinc/elements/blob/main/packages/playback-core/src/index.ts): `backBufferLength: 30`, `capLevelOnFPSDrop: true`, size cap on by default, `useNative()`, no IntersectionObserver
[^api]: [hls.js API docs](https://github.com/video-dev/hls.js/blob/master/docs/API.md)
[^hls]: [hls.js README](https://github.com/video-dev/hls.js#readme)
[^mbv]: Mux Background Video 0.2.3 (April 2026), which we read and ran in Chromium, Firefox and WebKit
[^mbvgh]: [mux-background-video README](https://github.com/muxinc/mux-background-video)
[^adr]: [Our convergence decision record](docs/adr/2026-11-25-a-kept-loop-converges-once-to-the-best-proven-quality.md) (hls.js's `loopBackBufferFlush`)

## Measured against Mux Player

![A 62-second hero the visitor scrolls past after 8 seconds. frugal-background-player downloads the first 15 s and never requests the rest: 15 s billed. Mux Player downloads the whole video: 62 s billed. Mux Background Video can't play it: DatoCMS videos are Mux Plus.](docs/images/hero-scrolled-past.svg)

https://github.com/user-attachments/assets/e52f2b1c-2373-403b-9d2f-176dafe0f04f

| Scenario | `<frugal-background-player>` | Mux Player, DatoCMS defaults |
|---|---|---|
| Looping 62 s hero; the visitor scrolls on after a few seconds | **15 s billed · 9.0 MB** | 62 s billed · 20.9 MB |
| The same hero; the visitor stays for 1.5 loops | 67 s billed · 44.9 MB\* | 62 s billed · 20.9 MB |
| A video three screens down | **11 s billed · 1.1 MB** | 11 s billed · 3.0 MB |
| Four card videos, on screen at load | **89 s billed · 8.1 MB** | 121 s billed · 14.6 MB |
| Four card videos, three screens down | **79 s billed · 7.7 MB** | 121 s billed · 14.6 MB |
| 4K source, default settings (both up to 2160p) | **96 s billed · 13.3 MB** | 148 s billed · 22.8 MB |
| 4K source, ours with `max-resolution="1080p"` | **40 s billed · 5.8 MB** | 164 s billed · 28.0 MB |

\* To start quickly on 4G, the hero's first segment comes in at a lower quality. Once the whole loop is in, that one segment is fetched again at the quality the connection proved (here 1080p), so every later pass plays at one quality: 5 billed seconds, once. The extra megabytes are 1080p against Mux Player's 720p.

At 1,000 visits like the first row: 250 streaming minutes against 1,035. One run in Chromium, "Fast 4G", phone-sized page (`npm run demo-video`). Every second Mux delivers, watched or not, counts as DatoCMS streaming time. Up to 1080p, quality changes megabytes, not billing; above 1080p, DatoCMS bills every second three times. 4K is already opt-in in DatoCMS, so the player takes it whenever the box needs it. Set `max-resolution="1080p"` to stop there.

![A 60-second loop below the fold, in six scroll stages. frugal-background-player downloads nothing at page load, one 5 s segment once the video is within two viewports, and the other 55 s while it plays in view. Mux Player downloads 5 s at page load, the other 55 s at once when it plays, and requests 30 s again each time the loop starts over. Mux Background Video downloads 15 s at page load in Chromium and all 60 s in Firefox and WebKit, where it plays unseen. Scrolled past and back in view, none downloads more.](docs/images/below-the-fold.svg)

## How it works

* The player is a thin wrapper over the [HLS.js](https://github.com/video-dev/hls.js/) playback engine, the same one used by the Mux Player.
* We use tested & tweaked parameters to create a set of sane defaults that minimize unnecessary buffering. The parameters were measured on Chrome, Firefox, and Safari on desktop and mobile (iOS and Android) under different connection speeds.
* Viewport detection is done via the standard [IntersectionObserver](https://developer.mozilla.org/en-US/docs/Web/API/Intersection_Observer_API) API
* Buffering behavior is our own logic on top of HLS.js's [Fine Tuning parameters](https://github.com/video-dev/hls.js/blob/master/docs/API.md)

## Install

```sh
npm install @datocms/frugal-background-player-for-mux
```

Install with npm. Other package managers aren't supported.

## With any Mux video, without DatoCMS

```js
import '@datocms/frugal-background-player-for-mux';
```

```html
<!-- Hero, on screen at page load: `priority` loads it at once. -->
<frugal-background-player class="hero-video" playback-id="HERO_PLAYBACK_ID" priority></frugal-background-player>

<!-- Below the fold: loads as it nears the viewport. -->
<frugal-background-player class="feature-video" playback-id="FEATURE_PLAYBACK_ID"></frugal-background-player>
```

Plain HTML needs the closing tag: browsers read `<frugal-background-player />` as an open tag. The framework components self-close as usual.

Nothing here depends on DatoCMS: any public Mux playback ID works, at any quality level (Basic, Plus, Premium), and the framework components below take a plain `playbackId` too. Outside DatoCMS:

- **MP4 fallback:** when hls.js fails, the element falls back to Mux's MP4 files only if the asset has them (`mp4_support` on in Mux). Without them, it skips to the poster and the error.
- **Other HLS sources:** `src` takes any HLS URL instead of `playback-id`, without clips or the automatic poster.
- **Billing:** the numbers in this README are DatoCMS streaming time. On your own Mux account, delivered seconds bill the same way, at your plan's rates.

## With DatoCMS

A video field gives its Mux playback ID through the Content Delivery API:

```graphql
query {
  homePage {
    heroVideo {
      video { muxPlaybackId }
    }
    featureVideo {
      video { muxPlaybackId }
    }
  }
}
```

```json
{
  "homePage": {
    "heroVideo": {
      "video": { "muxPlaybackId": "8kD4x01mQ6kZy7Fb2LxkbXo01bJ3P2Wv" }
    },
    "featureVideo": {
      "video": { "muxPlaybackId": "Vb02aPq7Zr3sKx8LmT5yWc01Jd4Hn6Fe" }
    }
  }
}
```

Each example receives that response as `data`.

### React and Next.js

```jsx
import { FrugalBackgroundPlayer } from '@datocms/frugal-background-player-for-mux/react';

export const HomePage = ({ data }) => {
  const { heroVideo, featureVideo } = data.homePage;
  return (
    <>
      {/* Hero, on screen at page load: `priority` loads it at once. */}
      <FrugalBackgroundPlayer className="hero-video" playbackId={heroVideo.video.muxPlaybackId} priority />

      {/* Below the fold: loads as it nears the viewport. */}
      <FrugalBackgroundPlayer className="feature-video" playbackId={featureVideo.video.muxPlaybackId} />
    </>
  );
};
```

### Vue and Nuxt

```vue
<script setup>
import { FrugalBackgroundPlayer } from '@datocms/frugal-background-player-for-mux/vue';

const { data } = defineProps(['data']);
const { heroVideo, featureVideo } = data.homePage;
</script>

<template>
  <!-- Hero, on screen at page load: `priority` loads it at once. -->
  <FrugalBackgroundPlayer class="hero-video" :playback-id="heroVideo.video.muxPlaybackId" priority />

  <!-- Below the fold: loads as it nears the viewport. -->
  <FrugalBackgroundPlayer class="feature-video" :playback-id="featureVideo.video.muxPlaybackId" />
</template>
```

### Svelte and SvelteKit

```svelte
<script>
  import { FrugalBackgroundPlayer } from '@datocms/frugal-background-player-for-mux/svelte';

  let { data } = $props();
  let { heroVideo, featureVideo } = $derived(data.homePage);
</script>

<!-- Hero, on screen at page load: `priority` loads it at once. -->
<FrugalBackgroundPlayer class="hero-video" playbackId={heroVideo.video.muxPlaybackId} priority />

<!-- Below the fold: loads as it nears the viewport. -->
<FrugalBackgroundPlayer class="feature-video" playbackId={featureVideo.video.muxPlaybackId} />
```

### Astro

```astro
---
import { FrugalBackgroundPlayer } from '@datocms/frugal-background-player-for-mux/astro';

const { heroVideo, featureVideo } = Astro.props.data.homePage;
---

<!-- Hero, on screen at page load: `priority` loads it at once. -->
<FrugalBackgroundPlayer class="hero-video" playbackId={heroVideo.video.muxPlaybackId} priority />

<!-- Below the fold: loads as it nears the viewport. -->
<FrugalBackgroundPlayer class="feature-video" playbackId={featureVideo.video.muxPlaybackId} />
```

## Styling

Each component renders one `<frugal-background-player>` tag. It passes `class`, `style`, `id`, `aria-*` and `data-*` to that tag. A shadow root inside holds the poster and the video:

```
<frugal-background-player class="hero-video">   ← your class and style
  #shadow-root
    <slot>                               ← your children: a placeholder until the poster loads
    <div class="sizer">                  ← height from `aspect-ratio`, if your CSS sets none
    <img part="poster">
    <video part="video">                 ← added near the viewport; fades in over the poster
    <div part="error">                   ← why the video can't play
    <button part="play">                 ← shown while the browser blocks autoplay
</frugal-background-player>
```

- **Size the tag** like an image: width and height, `aspect-ratio`, or `position: absolute; inset: 0`. It is `display: block`.
- **The poster and video cover your children.** Use children as a placeholder. Put overlay text next to the tag, not inside.
- **Reach inside** with these hooks:

```css
.hero-video {
  --background-video-object-fit: cover;        /* or contain */
  --background-video-object-position: center;
  --background-video-fade-duration: 0.3s;      /* poster to video */
}
.hero-video::part(poster),
.hero-video::part(video) { filter: brightness(0.8); }
.hero-video:state(playing) { outline: 2px solid lime; }
.hero-video::part(play) { background: rebeccapurple; }
.hero-video::part(error) { font-size: 14px; } /* the message when the video can't play */
```

In Svelte, style a component's class with `:global(.hero-video)`.

## Parameters

Components take the same options in camelCase, with the types below: `playbackId={'…'}`, `buffer={15}`, `priority={true}`. On the HTML tag, every value is a string (`buffer="15"`), and a boolean is on when present. `"false"` also means off. Leave an option out to get its default.

| Attribute | Type | Values |
|---|---|---|
| `playback-id`<br>(required, or `src`) | String | No default<br>A public Mux playback ID, e.g. `'8kD4x01mQ6kZy7Fb2LxkbXo01bJ3P2Wv'` |
| `src`<br>(required, or `playback-id`) | String | No default<br>Any HLS URL, e.g. `'https://example.com/video.m3u8'`<br>No clips or automatic poster |
| `priority` | Boolean | Default: off. Loads near the viewport; the poster lazy-loads<br>`true`: loads at once, for videos on screen at page load |
| `aspect-ratio` | String | Default: height from your CSS, or from the poster once loaded<br>As in CSS `aspect-ratio`, e.g. `'16/9'`<br>Reserves the height before loading |
| `poster` | String | Default: Mux's first frame of the video or clip<br>An image URL, e.g. `'/hero.jpg'` |
| `no-poster` | Boolean | Default: off, shows the poster<br>`true`: no poster |
| `clip-start`, `clip-end` | Number (seconds) | Default: the whole video<br>Seconds into the original video, e.g. `5` and `15` |
| `paused` | Boolean | Default: off. The element plays on screen and pauses off screen by itself<br>`true`: holds the current frame, even on screen<br>For your own pause button. `play()` and `pause()` toggle it |
| `no-loop` | Boolean | Default: off, loops<br>`true`: stops on the last frame |
| `include-audio` | Boolean | Default: off, skips the separate audio track<br>`true`: downloads it on Basic and Premium videos<br>Plus videos (DatoCMS) carry audio in the video segments either way |
| `respect-reduced-motion` | Boolean | Default: off, plays for every visitor<br>`true`: poster only, no video, for visitors who prefer reduced motion |
| `respect-save-data` | Boolean | Default: off, plays for every visitor<br>`true`: poster only, no video, for visitors who asked to save data |
| `hide-error-message` | Boolean | Default: off. When every fallback failed, the poster shows why<br>`true`: no message on the element. The `error` event still fires |
| `max-resolution` | String | Default: `'2160p'`<br>`'270p'`, `'360p'`, `'480p'`, `'540p'`, `'720p'`, `'1080p'`, `'1440p'`<br>Above 1080p, DatoCMS bills seconds 3× |
| `preload` | String | Default: preloads the first segment near the viewport<br>`'none'`: fetches only the playlist until visible |
| `buffer` | Number (seconds) | Default: `10`<br>`1` or more, e.g. `15`<br>How far ahead to buffer while playing |
| `mount-margin` | String or number | Default: `'200%'`<br>e.g. `2` (viewports) or `'800px'`<br>How near the viewport the player loads |
| `unload-margin` | String or number | Default: players stay loaded<br>Like `mount-margin`, e.g. `'400%'`<br>How far away the player unloads. It downloads again on return |
| `play-threshold` | Number | Default: `0.5`<br>`0.01` to `1`, e.g. `0.75`<br>Share of the element on screen needed to play |
| `max-loop-memory` | Number (megabytes) | Default: `128`, `64` on iPhones<br>e.g. `96`<br>Larger loops download again on each pass |
| `custom-domain` | String | Default: `'mux.com'`<br>Your Mux custom domain, e.g. `'video.example.com'` |
| `debug` | Boolean | Default: off<br>`true`: changes nothing, adds information: logs to `console.debug`, shows every fallback on the element, and fires `debug` events |

The video plays for every visitor by default. Set `respect-reduced-motion` and `respect-save-data` for better accessibility.

## Properties, methods and events

React's ref is the element. Vue exposes it as `element` on a template ref; Svelte gives it with `bind:element`.

| Member | Meaning |
|---|---|
| `state` | `idle`, `static`, `loading`, `paused`, `playing`, `blocked`, `ended` or `error` |
| `video` | The inner `<video>`, or `null` |
| `play()`, `pause()` | Remove or set `paused` |
| `statechange` event | `detail` is `{ state, previous }` |
| `error` event | Every fallback failed too. `detail.reason` says why |
| `debug` event | With `debug` only. `detail` is `{ type, reason, engine, nextEngine }`. `type` is `fallback` or `failure`. Send it to your error reporter |

Callbacks: `onStateChange`, `onError` and `onDebug` in React, `@state-change`, `@error` and `@debug` in Vue, `onstatechange`, `onerror` and `ondebug` in Svelte. The state callback also fires on mount, with `previous: null`. In Astro, add a listener in a `<script>`.

- `idle`: no player yet, or no source.
- `static`: the visitor prefers less motion or data, and you chose to respect it.
- `loading`: fetching the first frame.
- `paused`: ready, off screen, or paused by the page.
- `playing`
- `blocked`: the browser refused autoplay, as iOS Low Power Mode does. A play button shows; any tap starts the video.
- `ended`: a `no-loop` video finished.
- `error`: every engine failed. The poster stays, with the reason on it. The element retries after 5 s and 30 s, on reconnect, and on scrolling back.

When an engine fails, the element falls back to the browser's own players: native HLS where the browser has it, then Mux's MP4 file for the size (`high.mp4`, `medium.mp4` or `low.mp4`; DatoCMS always creates them). The video restarts from the beginning, and its quality stays fixed.

## Limits

- **Public playback IDs only:** no signed playback or DRM.
- **No sound, controls, captions or live streams.** Use Mux Player for those.
- **Content Security Policy:** allow `worker-src blob:`, `media-src blob: https://*.mux.com`, and `connect-src` and `img-src` for `https://*.mux.com`.
- **iPhones before iOS 17.1** use native HLS, so Safari decides the buffer. Lazy loading, the quality cap and pausing still work.
- **Hidden layers:** the element notices `display: none`, `opacity: 0` and `visibility: hidden` on a parent (`opacity` and `visibility` from Safari 17.4), not a layer covered by another. Hide inactive layers that way, or set `paused` and `preload="none"`. Don't keep a parent transparent until the video plays: style the element itself with `:state(playing)`.
- **Memory:** players stay loaded. On pages with dozens of videos, set `unload-margin`.

## License

[Apache 2.0](LICENSE). [NOTICE](NOTICE) thanks the projects this one builds on, starting with hls.js.
