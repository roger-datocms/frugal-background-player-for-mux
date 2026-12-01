<script>
  let isPaused = $state(false);
  let states = $state([]);
</script>

<main>
  <h1>SvelteKit</h1>
  <a id="to-other" href="/other">Other page</a>
  <button id="toggle" onclick={() => (isPaused = !isPaused)}>Toggle</button>
  <output id="states">{states.join(' ')}</output>
  <frugal-background-player id="hero" playback-id="4qfSFm8jFezaqtPKI6MUo6G9KiF4OKXK" priority paused={isPaused} style="display: block; width: 100%; aspect-ratio: 16 / 9" onstatechange={(event) => states.push(event.detail.state)}>
    <p id="overlay">Overlay text</p>
  </frugal-background-player>
  <div style="height: 120vh"></div>
  <frugal-background-player id="below" playback-id="vv01yq8OwZWEmIm01WC9IePqR8fRPg8UMy" style="display: block; width: 100%; aspect-ratio: 16 / 9"></frugal-background-player>
</main>
