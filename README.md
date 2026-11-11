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

We measured one run in Chromium over "Fast 4G" on a phone-sized page (`npm run demo-video`).

The two columns measure different things, and the element saves on each in a different way:

- **Billed seconds** count the seconds of video Mux delivers, watched or not. DatoCMS bills them as streaming time. The element cuts them by loading late, buffering little, pausing off screen, and keeping a loop it already downloaded.
- **Megabytes** depend on quality (bitrate). The element picks the smallest rendition that fills its box sharply. The video starts sooner and wastes no bandwidth on pixels nobody sees. Up to 1080p, quality doesn't change billing: a second at 360p bills the same as a second at 1080p.
- **Above 1080p**, DatoCMS counts every second three times. So the element stops at 1080p unless you set `max-resolution`.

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

In plain HTML, write the closing `</background-player>` tag. HTML has no self-closing custom elements: it would read `<background-player />` as an open tag and nest everything after it inside. The framework components below self-close as usual.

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

Set options as attributes on the tag, or as props on a component. Props use camelCase: `playback-id` becomes `playbackId`. Each row lists the attribute, then the prop when its name differs. Vue templates accept both forms.

**Only `playback-id` is required.** Use `src` instead for a non-Mux HLS URL. Every other option is optional: the "If left out" column says what you get without it.

- **Tag:** every value is a string, as in `buffer="6"`. A boolean attribute is on when present. The element also reads the value `false` as off: `paused="false"`.
- **Component:** pass real numbers and booleans, as in `buffer={6}` or `priority={isHero}`. `false` leaves the attribute off.
- **Optional options:** to keep the default or turn one off, leave it out. There is no `none` value for "off".

### Basics

| Attribute<br>Prop | Value | If left out | Effect |
|---|---|---|---|
| `playback-id`<br>`playbackId` | string | **Required**, unless you set `src` | The video's Mux playback ID. It must be a public one. |
| `priority` | boolean | The player waits until the element nears the viewport, and the poster lazy-loads | Marks a video that is on screen at page load, such as a hero. The element creates the player at once and fetches the poster eagerly. |
| `aspect-ratio`<br>`aspectRatio` | `16/9`, `16:9` or `1.78` | The element takes its height from the poster or video once they load, unless your CSS sizes it | Reserves the element's height before anything loads, which prevents a layout shift. It applies only when your CSS gives the element no height. |
| `poster` | URL | Mux's frame from the start of the video or clip | The image that shows until the video's first frame is ready. |
| `no-poster`<br>`noPoster` | boolean | The poster shows | Shows no poster: your children, or nothing, until the first frame. |
| `clip-start`, `clip-end`<br>`clipStart`, `clipEnd` | seconds | The whole video loops | Plays only part of the video, through [Mux instant clipping](https://www.mux.com/docs/guides/create-clips-from-your-videos). Count the seconds from the start of the original video. Set one or both. |

### Playback

| Attribute<br>Prop | Value | If left out | Effect |
|---|---|---|---|
| `paused` | boolean | The video plays while on screen | Holds the video on its current frame. The element's `play()` and `pause()` methods remove and set it. |
| `no-loop`<br>`noLoop` | boolean | The video loops | Plays the video once, then stays on its last frame. |
| `reduced-motion`<br>`reducedMotion` | `play` | Visitors who ask for reduced motion see only the poster, and download no video | `play` plays the video for them anyway. |
| `save-data`<br>`saveData` | `play` | Visitors whose browser asks to save data see only the poster, and download no video | `play` plays the video for them anyway. |
| `include-audio`<br>`includeAudio` | boolean | No separate audio track downloads | Downloads the separate audio track of Basic and Premium (fMP4) videos. The video stays muted, so this only costs bandwidth. Plus videos, such as DatoCMS's, carry audio inside the video segments either way. |

### Tuning

The defaults suit most pages.

| Attribute<br>Prop | Value | If left out | Effect |
|---|---|---|---|
| `max-resolution`<br>`maxResolution` | `270p`, `360p`, `480p`, `540p`, `720p`, `1080p`, `1440p` or `2160p` | `1080p` | Caps the quality. Under the cap, the element never loads a rendition larger than its box needs. `2160p` is Mux's highest, so it lifts the cap. Seconds above 1080p bill three times. |
| `preload` | `none` | The first segment preloads near the viewport, so playback starts without a wait | `none` fetches only the playlist until the video is visible. |
| `buffer` | seconds, `1` or more | `10` | How far ahead of the playhead the player downloads while playing. It fetches whole segments, so the real amount runs slightly higher. |
| `mount-margin`<br>`mountMargin` | `200%`, `2` or `800px` | `200%`: two viewports away | How near the viewport the element must be before it creates a player. A bare number counts viewports, so pixels need `px`. |
| `unload-margin`<br>`unloadMargin` | as `mount-margin` | Players stay loaded once created | Destroys the player when the element is this far from the viewport. That frees memory on pages with dozens of videos, but a returning player downloads its video again. The element raises a value at or below `mount-margin` to one viewport (or `1000px`) past it. |
| `play-threshold`<br>`playThreshold` | `0.01` to `1` | `0.5`: half the element on screen | The share of the element that must be on screen for it to play. An element also plays once it covers that share of the viewport, so a hero taller than the screen still plays. |
| `max-loop-memory`<br>`maxLoopMemory` | megabytes | `64` | The player keeps a whole loop in memory, so it downloads the loop only once. It doesn't keep a loop it estimates above this size; that loop downloads again on every pass. |

### Other sources and debugging

| Attribute<br>Prop | Value | If left out | Effect |
|---|---|---|---|
| `src` | URL | The element uses `playback-id` | An HLS playlist URL (`.m3u8`), instead of `playback-id`. Clips, the automatic poster and `custom-domain` need `playback-id`, so set `poster` yourself. |
| `custom-domain`<br>`customDomain` | domain | `mux.com` | Your Mux custom domain. With `example.com`, the element loads from `stream.example.com` and `image.example.com`. |
| `debug` | boolean | No logging | Logs each decision with `console.debug`. Chrome hides these messages until you enable the Verbose level. |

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

Mux publishes its own background video element, [`@mux/mux-background-video`](https://github.com/muxinc/mux-background-video). The two make different trade-offs. Mux's element ships its own HLS engine in about 4 kB, with no dependencies. This element loads hls.js, about 185 kB, to control what each video downloads.

**It can't play DatoCMS videos.** Mux Background Video plays only fMP4 segments, which Mux serves at its Basic and Premium levels. DatoCMS videos use Mux's Plus level, which streams MPEG-TS segments. Mux Background Video refuses them with `Unsupported segment format`.

We read the source of version 0.2.3 (April 2026). We also ran it in Chromium 153, Firefox 155 and WebKit 26.6 on a Mac.

| | `@mux/mux-background-video` 0.2.3 | `<background-player>` |
|---|---|---|
| Comes as | A custom element and a React component | A custom element, and React, Vue, Svelte and Astro components |
| Mux quality levels | Basic and Premium (fMP4 segments). It refuses Plus (MPEG-TS segments) | Basic, Plus and Premium |
| Script, gzipped | About 4 kB, no dependencies | About 8 kB, plus hls.js (about 185 kB) when the first video nears the viewport |
| Starts loading | When the page creates the element, on screen or not. With `preload="none"` or `"metadata"`, it waits for your script to call `play()` | When the element comes within two viewports. At once with `priority` |
| Plays | It sets `autoplay`, and the browser decides. Chromium pauses it off screen. Firefox and WebKit play it off screen too | Only while half the element is on screen and the tab is visible |
| Buffers ahead | 15 s, playing or paused. Where it plays off screen, it goes on to download the whole loop | 10 s while playing. Before that, the first segment. While paused, nothing more unless under 2 s remain |
| Quality | One rendition for the whole visit: the highest within `max-resolution`, else the first in Mux's playlist. It doesn't follow the element's size or the connection | The smallest rendition that fills the element, at up to 2× pixel density and 1080p by default. A slow connection gets a lower one |
| Poster | None built in. Its README shows how to add an `<img>` child | Mux's frame from the start of the video, by default |
| Reduced motion, save data | Not handled | Shows only the poster, unless you opt out |
| Clips | Add Mux's `asset_start_time` and `asset_end_time` to `src` | `clip-start` and `clip-end` |
| Audio track | Skipped, unless you set `audio` | Skipped on Basic and Premium videos, unless you set `include-audio`. Plus videos carry audio inside the video segments |
| Sound | Optional: `audio` loads the audio track | None |
| Mux Data | Yes, once the page loads `mux-embed` | None |

Both elements replay a fully buffered loop from memory, without downloading it again.

On iPhones, version 0.2.3 hands the stream to Safari's own HLS player. Safari then picks the quality and the buffer, and `max-resolution` has no effect. This element runs hls.js there from iOS 17.1.

Which to pick:

- **Mux Background Video** fits a hero from your own Mux account, at Basic or Premium quality. It keeps the page's script small, and offers sound and Mux Data.
- **`<background-player>`** fits DatoCMS videos, videos below the fold, and pages with several videos.
