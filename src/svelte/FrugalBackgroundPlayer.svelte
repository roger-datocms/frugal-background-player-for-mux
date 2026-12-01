<!--
  `<frugal-background-player>` as a Svelte 5 component. Props are the element's attributes in camelCase.
  `onstatechange` receives the current state once mounted, then every change. `ondebug` gets fallbacks and failures
  when `debug` is on. `bind:element` gives the element.
-->
<script lang="ts">
  import { onMount } from 'svelte';
  import { defineFrugalBackgroundPlayer } from '../element.js';
  import { toAttributes } from '../props.js';

  defineFrugalBackgroundPlayer();

  let { children, onstatechange, onerror, ondebug, element = $bindable(null), ...props } = $props();

  const attributes = $derived(toAttributes(props));

  onMount(() => {
    const target = element;
    if (!target) return;
    const handleStateChange = (event: Event) => onstatechange?.((event as CustomEvent).detail);
    const handleError = (event: Event) => onerror?.((event as CustomEvent).detail);
    const handleDebug = (event: Event) => ondebug?.((event as CustomEvent).detail);
    // After server rendering, the element can change state before this runs.
    onstatechange?.({ state: target.state, previous: null });
    target.addEventListener('statechange', handleStateChange);
    target.addEventListener('error', handleError);
    target.addEventListener('debug', handleDebug);
    return () => {
      target.removeEventListener('statechange', handleStateChange);
      target.removeEventListener('error', handleError);
      target.removeEventListener('debug', handleDebug);
    };
  });
</script>

<frugal-background-player bind:this={element} {...attributes}>{@render children?.()}</frugal-background-player>
