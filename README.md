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
npm install github:datocms/unofficial-smart-background-player-for-mux
```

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
```

In Svelte, style a component's class with `:global(.hero-video)`.

## Parameters

Components take the same options in camelCase, with the types below: `playbackId={'…'}`, `buffer={15}`, `priority={true}`. On the HTML tag, every value is a string (`buffer="15"`), and a boolean is on when present. `"false"` also means off. Leave an option out to get its default.

| Attribute | Type and example | If left out |
|---|---|---|
| `playback-id` | String: a public Mux playback ID, e.g. `'8kD4x01mQ6kZy7Fb2LxkbXo01bJ3P2Wv'` | **Required**, unless you set `src` |
| `src` | String: any HLS URL, e.g. `'https://example.com/video.m3u8'`. No clips or automatic poster | Uses `playback-id` |
| `priority` | Boolean, e.g. `true`. For videos on screen at page load: loads at once | Loads near the viewport; the poster lazy-loads |
| `aspect-ratio` | String or number, e.g. `'16/9'`, `'16:9'` or `1.78`. Reserves the height before loading | Height from your CSS, or from the poster once loaded |
| `poster` | String: an image URL, e.g. `'/hero.jpg'` | Mux's first frame of the video or clip |
| `no-poster` | Boolean, e.g. `true` | Shows the poster |
| `clip-start`, `clip-end` | Number (seconds into the original video), e.g. `5` and `15` | Loops the whole video |
| `paused` | Boolean, e.g. `true` | Plays while on screen |
| `no-loop` | Boolean, e.g. `true`. Stops on the last frame | Loops |
| `include-audio` | Boolean, e.g. `true`. Downloads the separate audio track of Basic and Premium videos | Skips it. Plus videos (DatoCMS) carry audio in the video segments |
| `reduced-motion` | `'poster'`: poster only, no video | Plays for every visitor |
| `save-data` | `'poster'`: poster only, no video | Plays for every visitor |
| `max-resolution` | One of `'270p'`, `'360p'`, `'480p'`, `'540p'`, `'720p'`, `'1080p'`, `'1440p'`, `'2160p'`. Above 1080p, DatoCMS bills seconds 3× | `'1080p'` |
| `preload` | `'none'`: fetches only the playlist until visible | Preloads the first segment near the viewport |
| `buffer` | Number (seconds ahead while playing, `1` or more), e.g. `15` | `10` |
| `mount-margin` | String or number: how near the player loads, e.g. `'200%'`, `2` (viewports) or `'800px'` | `'200%'` |
| `unload-margin` | Like `mount-margin`: how far the player unloads, e.g. `'400%'`. It downloads again on return | Players stay loaded |
| `play-threshold` | Number from `0.01` to `1` (share on screen needed to play), e.g. `0.75` | `0.5` |
| `max-loop-memory` | Number (megabytes), e.g. `128`. Larger loops download again on each pass | `64` |
| `custom-domain` | String: your Mux custom domain, e.g. `'video.example.com'` | `'mux.com'` |
| `debug` | Boolean, e.g. `true`. Logs to `console.debug` | No logs |

`reduced-motion` and `save-data` default to playing for everyone. Set them to `poster` for better accessibility.

## Properties, methods and events

React's ref is the element. Vue exposes it as `element` on a template ref; Svelte gives it with `bind:element`.

| Member | Meaning |
|---|---|
| `state` | `idle`, `static`, `loading`, `paused`, `playing`, `blocked`, `ended` or `error` |
| `video` | The inner `<video>`, or `null` |
| `play()`, `pause()` | Remove or set `paused` |
| `statechange` event | `detail` is `{ state, previous }` |
| `error` event | `detail.reason` says what failed |

Callbacks: `onStateChange` and `onError` in React, `@state-change` and `@error` in Vue, `onstatechange` and `onerror` in Svelte. The state callback also fires on mount, with `previous: null`. In Astro, add a listener in a `<script>`.

- `idle`: no player yet, or no source.
- `static`: the visitor prefers less motion or data, and you set `poster` for it.
- `loading`: fetching the first frame.
- `paused`: ready, off screen, or paused by the page.
- `playing`
- `blocked`: the browser refused autoplay, as iOS Low Power Mode does. The next tap starts it.
- `ended`: a `no-loop` video finished.
- `error`: playback failed. The poster stays. The element retries after 5 s and 30 s, on reconnect, and on scrolling back.

## Limits

- **Public playback IDs only:** no signed playback or DRM.
- **No sound, controls, captions or live streams.** Use Mux Player for those.
- **Content Security Policy:** allow `worker-src blob:`, `media-src blob:`, and `connect-src` and `img-src` for `*.mux.com`.
- **iPhones before iOS 17.1** use native HLS, so Safari decides the buffer. Lazy loading, the quality cap and pausing still work.
- **Memory:** players stay loaded. On pages with dozens of videos, set `unload-margin`.

## Compared with Mux Background Video

Mux publishes its own element, [`@mux/mux-background-video`](https://github.com/muxinc/mux-background-video). **It can't play DatoCMS videos:** it supports only fMP4 (Basic and Premium), and DatoCMS uses Plus (MPEG-TS). We read version 0.2.3 (April 2026) and ran it in Chromium, Firefox and WebKit.

| | `@mux/mux-background-video` 0.2.3 | `<background-player>` |
|---|---|---|
| Comes as | Custom element, React | Custom element, React, Vue, Svelte, Astro |
| Mux quality levels | Basic, Premium | Basic, Plus, Premium |
| Script, gzipped | ~4 kB, no dependencies | ~8 kB, plus hls.js (~185 kB) near the first video |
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
