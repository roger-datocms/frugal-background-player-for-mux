<script setup>
import { ref } from 'vue';

const isPaused = ref(false);
const states = ref([]);
</script>

<template>
  <main>
    <h1>Nuxt</h1>
    <NuxtLink id="to-other" to="/other">Other page</NuxtLink>
    <button id="toggle" @click="isPaused = !isPaused">Toggle</button>
    <output id="states">{{ states.join(' ') }}</output>
    <smarter-background-video id="hero" playback-id="4qfSFm8jFezaqtPKI6MUo6G9KiF4OKXK" priority :paused="isPaused" style="display: block; width: 100%; aspect-ratio: 16 / 9" @statechange="states.push($event.detail.state)">
      <p id="overlay">Overlay text</p>
    </smarter-background-video>
    <div style="height: 120vh" />
    <smarter-background-video id="below" playback-id="vv01yq8OwZWEmIm01WC9IePqR8fRPg8UMy" style="display: block; width: 100%; aspect-ratio: 16 / 9" />
  </main>
</template>
