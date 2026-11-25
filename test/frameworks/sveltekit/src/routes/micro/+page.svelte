<script>
  // One import next to the element's makes every player on the page use the micro engine.
  import 'unofficial-smart-background-player-for-mux/micro-playback-engine';
  import { SvelteBackgroundPlayer } from 'unofficial-smart-background-player-for-mux/svelte';
</script>

<main>
  <h1>SvelteKit, micro engine</h1>
  <SvelteBackgroundPlayer id="hero" playbackId="4qfSFm8jFezaqtPKI6MUo6G9KiF4OKXK" priority style="display: block; width: 100%; aspect-ratio: 16 / 9" />
</main>
