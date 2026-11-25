# unofficial-smart-background-player-for-mux

> [!WARNING]
> This player is currently in public alpha testing and not yet recommended for production use. If it's helpful, please try it and report any issues you find.

`<background-player>` plays muted, looping background videos from [Mux](https://www.mux.com): heroes, sections and cards. It downloads far less than Mux Player. It loads a video only as the visitor nears it, and plays it only while on screen. It buffers a few seconds and never downloads a loop twice.

Mux doesn't make or endorse this project.

## Side by side with Mux Player

https://github.com/user-attachments/assets/2cc8c726-1aa4-4cd4-ac6d-7b0f90093aea

| Scenario | Mux Player, DatoCMS defaults | `<background-player>` |
|---|---|---|
| Looping 62 s hero; the visitor scrolls on after a few seconds | 62 s billed · 20.9 MB | **15 s billed · 5.4 MB** |
| The same hero; the visitor stays for 1.5 loops | 62 s billed · 20.9 MB | 62 s billed · 20.9 MB |
| A video three screens down | 11 s billed · 3.0 MB | **11 s billed · 1.1 MB** |
| Four card videos, on screen at load | 116 s billed · 13.7 MB | **84 s billed · 7.9 MB** |
| Four card videos, three screens down | 121 s billed · 14.6 MB | **79 s billed · 7.7 MB** |
| 4K source, both up to 2160p | 164 s billed · 28.0 MB | **104 s billed · 17.8 MB** |
| 4K source, default settings (ours stops at 1080p) | 164 s billed · 28.0 MB | **40 s billed · 5.8 MB** |

At 1,000 visits like the first row: 1,035 streaming minutes against 250. One run in Chromium, "Fast 4G", phone-sized page (`npm run demo-video`).

- **Billed seconds:** every second Mux delivers, watched or not, counts as DatoCMS streaming time. We cut them by loading late, buffering little, pausing off screen and keeping loops in memory.
- **Megabytes** follow quality. We pick the smallest rendition that fills the box, so the video starts sooner. Up to 1080p, quality doesn't change billing.
- **Above 1080p**, DatoCMS bills every second three times. So we stop at 1080p unless you set `max-resolution`.

## Install

```sh
npm install github:datocms/mux-smarter-background-video-player
```

Install with npm. Other package managers aren't supported.

## With any Mux video

```js
import 'unofficial-smart-background-player-for-mux';
```

```html
<!-- Hero, on screen at page load: `priority` loads it at once. -->
<background-player class="hero-video" playback-id="HERO_PLAYBACK_ID" priority></background-player>

<!-- Below the fold: loads as it nears the viewport. -->
<background-player class="feature-video" playback-id="FEATURE_PLAYBACK_ID"></background-player>
```

Plain HTML needs the closing tag: browsers read `<background-player />` as an open tag. The framework components self-close as usual.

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
import { ReactBackgroundPlayer } from 'unofficial-smart-background-player-for-mux/react';

export const HomePage = ({ data }) => {
  const { heroVideo, featureVideo } = data.homePage;
  return (
    <>
      {/* Hero, on screen at page load: `priority` loads it at once. */}
      <ReactBackgroundPlayer className="hero-video" playbackId={heroVideo.video.muxPlaybackId} priority />

      {/* Below the fold: loads as it nears the viewport. */}
      <ReactBackgroundPlayer className="feature-video" playbackId={featureVideo.video.muxPlaybackId} />
    </>
  );
};
```

### Vue and Nuxt

```vue
<script setup>
import { VueBackgroundPlayer } from 'unofficial-smart-background-player-for-mux/vue';

const { data } = defineProps(['data']);
const { heroVideo, featureVideo } = data.homePage;
</script>

<template>
  <!-- Hero, on screen at page load: `priority` loads it at once. -->
  <VueBackgroundPlayer class="hero-video" :playback-id="heroVideo.video.muxPlaybackId" priority />

  <!-- Below the fold: loads as it nears the viewport. -->
  <VueBackgroundPlayer class="feature-video" :playback-id="featureVideo.video.muxPlaybackId" />
</template>
```

### Svelte and SvelteKit

```svelte
<script>
  import { SvelteBackgroundPlayer } from 'unofficial-smart-background-player-for-mux/svelte';

  let { data } = $props();
  let { heroVideo, featureVideo } = $derived(data.homePage);
</script>

<!-- Hero, on screen at page load: `priority` loads it at once. -->
<SvelteBackgroundPlayer class="hero-video" playbackId={heroVideo.video.muxPlaybackId} priority />

<!-- Below the fold: loads as it nears the viewport. -->
<SvelteBackgroundPlayer class="feature-video" playbackId={featureVideo.video.muxPlaybackId} />
```

### Astro

```astro
---
import { AstroBackgroundPlayer } from 'unofficial-smart-background-player-for-mux/astro';

const { heroVideo, featureVideo } = Astro.props.data.homePage;
---

<!-- Hero, on screen at page load: `priority` loads it at once. -->
<AstroBackgroundPlayer class="hero-video" playbackId={heroVideo.video.muxPlaybackId} priority />

<!-- Below the fold: loads as it nears the viewport. -->
<AstroBackgroundPlayer class="feature-video" playbackId={featureVideo.video.muxPlaybackId} />
```

## Styling

Each component renders one `<background-player>` tag. It passes `class`, `style`, `id`, `aria-*` and `data-*` to that tag. A shadow root inside holds the poster and the video:

```
<background-player class="hero-video">   ← your class and style
  #shadow-root
    <slot>                               ← your children: a placeholder until the poster loads
    <div class="sizer">                  ← height from `aspect-ratio`, if your CSS sets none
    <img part="poster">
    <video part="video">                 ← added near the viewport; fades in over the poster
    <div part="error">                   ← why the video can't play
    <button part="play">                 ← shown while the browser blocks autoplay
</background-player>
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
| `max-resolution` | String | Default: `'1080p'`<br>`'270p'`, `'360p'`, `'480p'`, `'540p'`, `'720p'`, `'1440p'`, `'2160p'`<br>Above 1080p, DatoCMS bills seconds 3× |
| `preload` | String | Default: preloads the first segment near the viewport<br>`'none'`: fetches only the playlist until visible |
| `buffer` | Number (seconds) | Default: `10`<br>`1` or more, e.g. `15`<br>How far ahead to buffer while playing |
| `mount-margin` | String or number | Default: `'200%'`<br>e.g. `2` (viewports) or `'800px'`<br>How near the viewport the player loads |
| `unload-margin` | String or number | Default: players stay loaded<br>Like `mount-margin`, e.g. `'400%'`<br>How far away the player unloads. It downloads again on return |
| `play-threshold` | Number | Default: `0.5`<br>`0.01` to `1`, e.g. `0.75`<br>Share of the element on screen needed to play |
| `max-loop-memory` | Number (megabytes) | Default: `64`<br>e.g. `128`<br>Larger loops download again on each pass |
| `custom-domain` | String | Default: `'mux.com'`<br>Your Mux custom domain, e.g. `'video.example.com'` |
| `debug` | Boolean | Default: off<br>`true`: changes nothing, adds information: logs to `console.debug`, shows every fallback on the element, and fires `debug` events |

The video plays for every visitor by default. Set `respect-reduced-motion` and `respect-save-data` for better accessibility.

## The micro engine

The default engine, hls.js, is stable and well tested. The micro engine is an experimental rewrite for this one use: decorative background videos. It is about 8 kB gzipped against hls.js's 185 kB, so the video starts sooner, most of all on slow connections. It deliberately leaves out what hls.js offers beyond that: live streams, encrypted streams, captions, separate audio tracks (`include-audio`) and codecs other than H.264.

To use it, add one import next to the element's. Every video on the site then plays with the micro engine, and hls.js is never downloaded. There is nothing to set on the tag. With script tags, load `standalone/micro-playback-engine.js` first. If your framework loads the import later than the element's (a layout registers the element, a page imports the engine), players switch to the micro engine when it arrives, but hls.js may have been downloaded by then.

```js
import 'unofficial-smart-background-player-for-mux';
import 'unofficial-smart-background-player-for-mux/micro-playback-engine';
```

Without Media Source Extensions (iPhones before iOS 17.1), either engine becomes the browser's own HLS player.

Feel free to try it, and tell us how it works for you.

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
- **Memory:** players stay loaded. On pages with dozens of videos, set `unload-margin`.

## Compared with the DatoCMS video players

DatoCMS's `<VideoPlayer>` in [`react-datocms`](https://github.com/datocms/react-datocms/blob/master/docs/video-player.md), [`vue-datocms`](https://github.com/datocms/vue-datocms/tree/master/src/components/VideoPlayer) and [`datocms-svelte`](https://github.com/datocms/datocms-svelte/tree/main/src/lib/components/VideoPlayer) wraps [Mux Player](https://www.mux.com/player). Mux Player suits videos people choose to watch: controls, sound, captions, fullscreen, and a deep buffer.

A background video differs. Nobody presses play, many visitors scroll past, and every delivered second bills. So `<background-player>` drives hls.js, the engine inside Mux Player, directly.

- **Use `<VideoPlayer>`** for videos people watch.
- **Use `<background-player>`** for muted, looping decoration. A page can use both.

Both import the same `hls.js` package, so a bundler ships it once. We checked with Mux Player 3.14.1, npm and esbuild.

## Compared with Mux Background Video

Mux publishes its own element, [`@mux/mux-background-video`](https://github.com/muxinc/mux-background-video). **It can't play DatoCMS videos:** it supports only fMP4 (Basic and Premium), and DatoCMS uses Plus (MPEG-TS). We read version 0.2.3 (April 2026) and ran it in Chromium, Firefox and WebKit.

| | `@mux/mux-background-video` 0.2.3 | `<background-player>` |
|---|---|---|
| Comes as | Custom element, React | Custom element, React, Vue, Svelte, Astro |
| Mux quality levels | Basic, Premium | Basic, Plus, Premium |
| Script, gzipped | ~4 kB, no dependencies | ~6 kB, plus hls.js (~185 kB) near the first video. ~14 kB in all with the micro engine |
| Starts loading | At page load, on screen or not | Within two viewports, or at once with `priority` |
| Plays | Autoplay: Chromium pauses it off screen, Firefox and WebKit don't | Only while half on screen, in a visible tab |
| Buffers ahead | 15 s. Where it plays off screen, the whole loop | 10 s while playing; little while paused |
| Quality | One rendition: the highest within `max-resolution` | The smallest that fills the box, up to 1080p by default |
| Poster | Add your own `<img>` | Mux's first frame |
| Audio track | Skipped unless `audio` | Skipped unless `include-audio` |
| Sound, Mux Data | Yes | No |

Both replay a buffered loop from memory. On iPhones, Mux's element uses Safari's own HLS player, which ignores `max-resolution`.

- **Pick Mux Background Video** for a hero from your own Basic or Premium Mux account, with sound or Mux Data.
- **Pick `<background-player>`** for DatoCMS videos, videos below the fold, and pages with several videos.

## License

[Apache 2.0](LICENSE). [NOTICE](NOTICE) thanks the projects this one builds on, starting with hls.js.
