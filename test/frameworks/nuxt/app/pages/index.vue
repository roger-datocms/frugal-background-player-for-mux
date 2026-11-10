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
    <smarter-background-video id="hero" playback-id="goGuGfWk00LaymzN28ox44TAz00xOxea8i" priority :paused="isPaused" style="display: block; width: 100%; aspect-ratio: 16 / 9" @statechange="states.push($event.detail.state)">
      <p id="overlay">Overlay text</p>
    </smarter-background-video>
    <div style="height: 120vh" />
    <smarter-background-video id="below" playback-id="5Tz902WgAavFoB025U5eNZ5fHubUk6tzwa" style="display: block; width: 100%; aspect-ratio: 16 / 9" />
  </main>
</template>
