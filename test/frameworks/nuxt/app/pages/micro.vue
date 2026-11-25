<script setup>
// One import next to the element's makes every player on the page use the micro engine.
import 'unofficial-smart-background-player-for-mux/micro-playback-engine';
import { VueBackgroundPlayer } from 'unofficial-smart-background-player-for-mux/vue';
</script>

<template>
  <main>
    <h1>Nuxt, micro engine</h1>
    <VueBackgroundPlayer id="hero" playback-id="4qfSFm8jFezaqtPKI6MUo6G9KiF4OKXK" priority style="display: block; width: 100%; aspect-ratio: 16 / 9" />
  </main>
</template>
