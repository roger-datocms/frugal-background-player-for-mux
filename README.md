# mux-smarter-background-video-player

`<smarter-background-video>` plays muted, looping background videos from [Mux](https://www.mux.com) for heroes, sections and cards. It downloads far less than Mux Player. It loads a video only when the visitor is about to see it, and plays it only while it is on screen. It buffers a few seconds, not the whole video, and never downloads a loop twice.

This is an independent project. It is not made or endorsed by Mux.

## Side by side with Mux Player

https://github.com/user-attachments/assets/2cc8c726-1aa4-4cd4-ac6d-7b0f90093aea

| Scenario | Mux Player, DatoCMS defaults | `<smarter-background-video>` |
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
npm install github:datocms/mux-smarter-background-video-player
```

## With any Mux video

Import the package once, then use the tag with a public playback ID:

```js
import 'mux-smarter-background-video-player';
```

```html
<smarter-background-video playback-id="YOUR_PLAYBACK_ID" priority></smarter-background-video>
```

Size the element with CSS, like an image, or set `aspect-ratio`; either avoids a layout shift. Add `priority` to a video that is on screen at page load.

## With DatoCMS

Ask the Content Delivery API for the video's Mux playback ID:

```ts
// lib/datocms.ts
import { executeQuery } from '@datocms/cda-client';

const query = `
  query {
    homePage {
      heroVideo {
        video { muxPlaybackId }
      }
    }
  }
`;

export const getHeroVideo = async () => {
  const { homePage } = await executeQuery(query, { token: process.env.DATOCMS_API_TOKEN });
  return homePage.heroVideo.video;
};
```

Then pass it to the component for your framework.

### React and Next.js

```jsx
import { SmarterBackgroundVideo } from 'mux-smarter-background-video-player/react';
import { getHeroVideo } from '../lib/datocms';

export default async function Home() {
  const video = await getHeroVideo();
  return (
    <SmarterBackgroundVideo playbackId={video.muxPlaybackId} priority>
      <h1>Headline over the video</h1>
    </SmarterBackgroundVideo>
  );
}
```

### Vue and Nuxt

```vue
<script setup>
import { SmarterBackgroundVideo } from 'mux-smarter-background-video-player/vue';
import { getHeroVideo } from '~/lib/datocms';

const { data: video } = await useAsyncData('hero-video', getHeroVideo);
</script>

<template>
  <SmarterBackgroundVideo :playback-id="video.muxPlaybackId" priority />
</template>
```

### Svelte and SvelteKit

```js
// src/routes/+page.server.js
import { getHeroVideo } from '$lib/datocms';

export const load = async () => ({ video: await getHeroVideo() });
```

```svelte
<!-- src/routes/+page.svelte -->
<script>
  import { SmarterBackgroundVideo } from 'mux-smarter-background-video-player/svelte';

  let { data } = $props();
</script>

<SmarterBackgroundVideo playbackId={data.video.muxPlaybackId} priority />
```

### Astro

```astro
---
import { SmarterBackgroundVideo } from 'mux-smarter-background-video-player/astro';
import { getHeroVideo } from '../lib/datocms';

const video = await getHeroVideo();
---

<SmarterBackgroundVideo playbackId={video.muxPlaybackId} priority />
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
