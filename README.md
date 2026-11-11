# unofficial-smart-background-player-for-mux

> [!WARNING]
> This player is currently in public alpha testing and not yet recommended for production use. If it's helpful, please try it and report any issues you find.

`<background-player>` plays muted, looping background videos from [Mux](https://www.mux.com) for heroes, sections and cards. It downloads far less than Mux Player. It loads a video only when the visitor is about to see it, and plays it only while it is on screen. It buffers a few seconds, not the whole video, and never downloads a loop twice.

This is an independent project. It is not made or endorsed by Mux.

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

At 1,000 visits like the first row, that comes to 1,035 streaming minutes against 250.

**Billed** means the seconds of video Mux delivers, watched or not. DatoCMS bills them as streaming time, and counts seconds above 1080p three times. We measured one run in Chromium over "Fast 4G" on a phone-sized page (`npm run demo-video`).

## Install

```sh
npm install github:datocms/unofficial-smart-background-player-for-mux
```

## With any Mux video

Import the package once, then use the tag with a public playback ID:

```js
import 'unofficial-smart-background-player-for-mux';
```

```html
<!-- Hero, on screen at page load. `priority` creates the player at once and fetches the poster eagerly. -->
<background-player class="hero-video" playback-id="HERO_PLAYBACK_ID" priority></background-player>

<!-- Below the fold, no `priority`: the player loads only as the video nears the viewport. -->
<background-player class="feature-video" playback-id="FEATURE_PLAYBACK_ID"></background-player>
```

Size the element with CSS, like an image, or set `aspect-ratio`; either avoids a layout shift. See [Styling](#styling).

## With DatoCMS

A video field returns its Mux playback ID in the Content Delivery API. This query asks for a hero video and a video further down the page, each a single asset field:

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

Each example below receives that response as `data`. Only the hero gets `priority`: it creates the player at once and fetches the poster eagerly. Without it, the player loads only as the video nears the viewport.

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

Every component renders one `<background-player>` tag. Props it doesn't know (`className` or `class`, `style`, `id`, `aria-*`, `data-*`) go onto that tag, so you style it like any element. Inside, a shadow root holds the poster and the video:

```
<background-player class="hero-video">   ← your class, style and other props land here
  #shadow-root
    <slot>                               ← your children: a placeholder until the poster loads
    <div class="sizer">                  ← gives the tag a height from `aspect-ratio` when your CSS gives none
    <img part="poster">                  ← the poster; Mux's first frame by default
    <video part="video">                 ← added as the video nears the viewport; fades in over the poster
</background-player>
```

- **The tag** is `display: block`, `position: relative` and `overflow: hidden`. Give it a size with your CSS: a width and a height, an `aspect-ratio`, or `position: absolute; inset: 0` inside a sized parent.
- **The poster, the video and your children** fill the tag with `position: absolute; inset: 0`. The poster and video paint above your children, so children work as a placeholder (a blurred thumbnail, for example). Put text that goes over the video next to the tag, not inside it.
- **Inside the shadow root**, your CSS reaches only what the element exposes:

```css
.hero-video {
  position: absolute;
  inset: 0;
  --background-video-object-fit: cover;        /* or contain */
  --background-video-object-position: center;
  --background-video-fade-duration: 0.3s;      /* poster to video */
}
.hero-video::part(poster),
.hero-video::part(video) { filter: brightness(0.8); }
.hero-video:state(playing) { outline: 2px solid lime; }
```

`:state()` matches the element's state: `idle`, `static`, `loading`, `paused`, `playing`, `blocked`, `ended` or `error`.

In Svelte, a class passed to a component isn't scoped: style it with `:global(.hero-video)`.

## Parameters

The tag takes these attributes. The components take them as camelCase props: `playback-id` becomes `playbackId`, `clip-end` becomes `clipEnd`.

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

## Properties, methods and events

The element has these members. In React, the component's ref is the element. In Vue, a template ref exposes it as `element`; in Svelte, `bind:element` gives it.

| Member | Meaning |
|---|---|
| `state` | `idle`, `static`, `loading`, `paused`, `playing`, `blocked`, `ended` or `error`. |
| `video` | The inner `<video>` while a player exists, else `null`. |
| `play()`, `pause()` | Remove or set the `paused` attribute. |
| `statechange` event | `event.detail` is `{ state, previous }`. |
| `error` event | `event.detail.reason` says what failed. |

The components take the events as callbacks: `onStateChange` and `onError` in React, `@state-change` and `@error` in Vue, `onstatechange` and `onerror` in Svelte. The state callback runs once on mount with the current state and `previous: null`, so a server-rendered component never misses a state. Astro components have no client callbacks: add a listener in a `<script>`.

States:

- `idle`: no player exists. The element is far away, or has no source.
- `static`: the visitor prefers reduced motion or saving data. Only the poster shows.
- `loading`: a player is fetching its first frame, or is about to play.
- `paused`: ready, and waiting to be visible, or paused by the page.
- `playing`
- `blocked`: the browser refused autoplay, as iOS does in Low Power Mode. The next tap or key press starts it.
- `ended`: a `no-loop` video reached its end.
- `error`: playback failed. The poster stays. The element retries after 5 and 30 seconds, when the browser comes back online, and when the element comes near again.

## Limits

- **Public playback IDs only.** Signed playback (tokens) and DRM are not supported.
- **No sound, controls, captions or live streams.** Use Mux Player for those.
- **Content Security Policy:** allow `worker-src blob:` and `media-src blob:` for hls.js, and `connect-src` and `img-src` for `stream.mux.com`, `*.mux.com` and `image.mux.com`.
- **Native HLS** (iPhones before iOS 17.1): the browser decides how much to buffer. The element still delays loading, limits the resolution and pauses.
- **Billing:** Mux counts every second of video it delivers, watched or not, and DatoCMS bills that as streaming time. This element lowers what it delivers; it can't make an autoplaying video free.
- **Memory:** a player stays until its element leaves the page. On a page with dozens of videos, set `unload-margin`. A destroyed player downloads its video again when it comes back.

## Compared with Mux Background Video

Mux has its own element, [`@mux/mux-background-video`](https://github.com/muxinc/mux-background-video). We compared against its version 0.2.3. It aims for a small bundle; this element aims to deliver less video.

| | `@mux/mux-background-video` | `<background-player>` |
|---|---|---|
| Starts loading | At page load | When the element nears the viewport |
| Plays | Always, on screen or not | Only while on screen and the tab is visible |
| Buffers ahead | 15 s, always. It keeps playing after the visitor scrolls past, so it keeps downloading until it holds the whole loop | 10 s while playing. Off screen it pauses and stops once about 2 s are buffered |
| Quality | One fixed rendition: the highest under `max-resolution`, else the stream's first | Picked from the element's size and the screen's pixel density, up to 1080p by default |
| Poster | None; add your own `<img>` | Mux's first frame, by default |
| Mux video quality levels | Basic and Premium only (fMP4 segments) | All, including Plus (MPEG-TS segments) |
| Engine | Its own small HLS engine | hls.js, loaded when the first video nears the viewport |
| Also has | Sound (`audio`), Mux Data | Clips, reduced motion and save data, a React, Vue, Svelte and Astro component each |

We have not measured it in the side-by-side demo.
