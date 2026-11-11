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
<background-player playback-id="HERO_PLAYBACK_ID" priority></background-player>

<!-- Below the fold, no `priority`: the player loads only as the video nears the viewport. -->
<background-player playback-id="FEATURE_PLAYBACK_ID"></background-player>
```

Size the element with CSS, like an image, or set `aspect-ratio`; either avoids a layout shift.

## With DatoCMS

A video field returns its Mux playback ID in the Content Delivery API. This query asks for a hero video (a single asset field) and the videos further down the page (a gallery field):

```graphql
query {
  homePage {
    heroVideo {
      video { muxPlaybackId }
    }
    featureVideos {
      id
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
    "featureVideos": [
      { "id": "Hq3NfL7tS2mWd9Xb", "video": { "muxPlaybackId": "Vb02aPq7Zr3sKx8LmT5yWc01Jd4Hn6Fe" } },
      { "id": "Rk8YpB2cJ5vQe1Ug", "video": { "muxPlaybackId": "Tz6Gm01wXe9Lp3Ka02Rb7Ny5Qs8Dh4Cv" } }
    ]
  }
}
```

Each example below receives that response as `data`. Only the hero gets `priority`: it creates the player at once and fetches the poster eagerly. Without it, a player loads only as its video nears the viewport.

### React and Next.js

```jsx
import { ReactBackgroundPlayer } from 'unofficial-smart-background-player-for-mux/react';

export const HomePage = ({ data }) => {
  const { heroVideo, featureVideos } = data.homePage;
  return (
    <>
      {/* Hero, on screen at page load: `priority` loads it at once. */}
      <ReactBackgroundPlayer playbackId={heroVideo.video.muxPlaybackId} priority />

      {/* Below the fold: each loads as it nears the viewport. */}
      {featureVideos.map(({ id, video }) => (
        <ReactBackgroundPlayer key={id} playbackId={video.muxPlaybackId} />
      ))}
    </>
  );
};
```

### Vue and Nuxt

```vue
<script setup>
import { VueBackgroundPlayer } from 'unofficial-smart-background-player-for-mux/vue';

const { data } = defineProps(['data']);
const { heroVideo, featureVideos } = data.homePage;
</script>

<template>
  <!-- Hero, on screen at page load: `priority` loads it at once. -->
  <VueBackgroundPlayer :playback-id="heroVideo.video.muxPlaybackId" priority />

  <!-- Below the fold: each loads as it nears the viewport. -->
  <VueBackgroundPlayer v-for="{ id, video } in featureVideos" :key="id" :playback-id="video.muxPlaybackId" />
</template>
```

### Svelte and SvelteKit

```svelte
<script>
  import { SvelteBackgroundPlayer } from 'unofficial-smart-background-player-for-mux/svelte';

  let { data } = $props();
  let { heroVideo, featureVideos } = $derived(data.homePage);
</script>

<!-- Hero, on screen at page load: `priority` loads it at once. -->
<SvelteBackgroundPlayer playbackId={heroVideo.video.muxPlaybackId} priority />

<!-- Below the fold: each loads as it nears the viewport. -->
{#each featureVideos as { id, video } (id)}
  <SvelteBackgroundPlayer playbackId={video.muxPlaybackId} />
{/each}
```

### Astro

```astro
---
import { AstroBackgroundPlayer } from 'unofficial-smart-background-player-for-mux/astro';

const { heroVideo, featureVideos } = Astro.props.data.homePage;
---

<!-- Hero, on screen at page load: `priority` loads it at once. -->
<AstroBackgroundPlayer playbackId={heroVideo.video.muxPlaybackId} priority />

<!-- Below the fold: each loads as it nears the viewport. -->
{featureVideos.map(({ video }) => <AstroBackgroundPlayer playbackId={video.muxPlaybackId} />)}
```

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
