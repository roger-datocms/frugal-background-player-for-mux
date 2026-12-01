<script>
  // Runs on the server too, where it registers nothing.
  import '@datocms/frugal-background-player-for-mux';

  let { children } = $props();
</script>

{@render children()}
