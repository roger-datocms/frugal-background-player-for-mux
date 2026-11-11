<!--
  `<smarter-background-video>` as a Svelte 5 component. Props are the element's attributes in camelCase.
  `onstatechange` receives the current state once mounted, then every change. `bind:element` gives the element.
-->
<script lang="ts">
  import { onMount } from 'svelte';
  import { defineSmarterBackgroundVideo } from '../element.js';
  import { toAttributes } from '../props.js';

  defineSmarterBackgroundVideo();

  let { children, onstatechange, onerror, element = $bindable(null), ...props } = $props();

  const attributes = $derived(toAttributes(props));

  onMount(() => {
    const target = element;
    if (!target) return;
    const handleStateChange = (event: Event) => onstatechange?.((event as CustomEvent).detail);
    const handleError = (event: Event) => onerror?.((event as CustomEvent).detail);
    // After server rendering, the element can change state before this runs.
    onstatechange?.({ state: target.state, previous: null });
    target.addEventListener('statechange', handleStateChange);
    target.addEventListener('error', handleError);
    return () => {
      target.removeEventListener('statechange', handleStateChange);
      target.removeEventListener('error', handleError);
    };
  });
</script>

<smarter-background-video bind:this={element} {...attributes}>{@render children?.()}</smarter-background-video>
