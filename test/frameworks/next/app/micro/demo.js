'use client';

// One import next to the element's makes every player on the page use the micro engine.
import 'unofficial-smart-background-player-for-mux/micro-playback-engine';
import { ReactBackgroundPlayer } from 'unofficial-smart-background-player-for-mux/react';

export const MicroDemo = () => (
  <main>
    <h1>Next.js, micro engine</h1>
    <ReactBackgroundPlayer id="hero" playbackId="4qfSFm8jFezaqtPKI6MUo6G9KiF4OKXK" priority style={{ display: 'block', width: '100%', aspectRatio: '16 / 9' }} />
  </main>
);
