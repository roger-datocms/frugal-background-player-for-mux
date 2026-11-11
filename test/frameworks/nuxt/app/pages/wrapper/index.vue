<script setup>
import { ref } from 'vue';
import { VueBackgroundPlayer } from 'unofficial-smart-background-player-for-mux/vue';

const isPaused = ref(false);
const states = ref([]);
</script>

<template>
  <main>
    <h1>Nuxt, Vue wrapper</h1>
    <NuxtLink id="to-other" to="/wrapper/other">Other page</NuxtLink>
    <button id="toggle" @click="isPaused = !isPaused">Toggle</button>
    <output id="states">{{ states.join(' ') }}</output>
    <VueBackgroundPlayer id="hero" playback-id="4qfSFm8jFezaqtPKI6MUo6G9KiF4OKXK" priority :paused="isPaused" style="display: block; width: 100%; aspect-ratio: 16 / 9" @state-change="({ state }) => states.push(state)">
      <p id="overlay">Overlay text</p>
    </VueBackgroundPlayer>
    <div style="height: 120vh" />
    <VueBackgroundPlayer id="below" playback-id="vv01yq8OwZWEmIm01WC9IePqR8fRPg8UMy" style="display: block; width: 100%; aspect-ratio: 16 / 9" />
  </main>
</template>
