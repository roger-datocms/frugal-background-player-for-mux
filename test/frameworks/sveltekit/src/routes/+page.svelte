<script>
  let isPaused = $state(false);
  let states = $state([]);
</script>

<main>
  <h1>SvelteKit</h1>
  <a id="to-other" href="/other">Other page</a>
  <button id="toggle" onclick={() => (isPaused = !isPaused)}>Toggle</button>
  <output id="states">{states.join(' ')}</output>
  <smarter-background-video id="hero" playback-id="goGuGfWk00LaymzN28ox44TAz00xOxea8i" priority paused={isPaused} style="display: block; width: 100%; aspect-ratio: 16 / 9" onstatechange={(event) => states.push(event.detail.state)}>
    <p id="overlay">Overlay text</p>
  </smarter-background-video>
  <div style="height: 120vh"></div>
  <smarter-background-video id="below" playback-id="5Tz902WgAavFoB025U5eNZ5fHubUk6tzwa" style="display: block; width: 100%; aspect-ratio: 16 / 9"></smarter-background-video>
</main>
