<script>
  import { SmarterBackgroundVideo } from 'mux-smarter-background-video-player/svelte';

  let isPaused = $state(false);
  let states = $state([]);
</script>

<main>
  <h1>SvelteKit, Svelte wrapper</h1>
  <a id="to-other" href="/wrapper/other">Other page</a>
  <button id="toggle" onclick={() => (isPaused = !isPaused)}>Toggle</button>
  <output id="states">{states.join(' ')}</output>
  <SmarterBackgroundVideo id="hero" playbackId="4qfSFm8jFezaqtPKI6MUo6G9KiF4OKXK" priority paused={isPaused} style="display: block; width: 100%; aspect-ratio: 16 / 9" onstatechange={({ state }) => states.push(state)}>
    <p id="overlay">Overlay text</p>
  </SmarterBackgroundVideo>
  <div style="height: 120vh"></div>
  <SmarterBackgroundVideo id="below" playbackId="vv01yq8OwZWEmIm01WC9IePqR8fRPg8UMy" style="display: block; width: 100%; aspect-ratio: 16 / 9" />
</main>
