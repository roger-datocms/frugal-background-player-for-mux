'use client';

import Link from 'next/link';
import { useState } from 'react';
import { SmarterBackgroundVideo } from 'mux-smarter-background-video-player/react';

const style = { display: 'block', width: '100%', aspectRatio: '16 / 9' };

export const WrapperDemo = () => {
  const [isPaused, setIsPaused] = useState(false);
  const [states, setStates] = useState([]);
  return (
    <>
      <h1>Next.js, React wrapper</h1>
      <Link id="to-other" href="/wrapper/other">Other page</Link>
      <button id="toggle" onClick={() => setIsPaused((value) => !value)}>Toggle</button>
      <output id="states">{states.join(' ')}</output>
      <SmarterBackgroundVideo id="hero" playbackId="4qfSFm8jFezaqtPKI6MUo6G9KiF4OKXK" priority paused={isPaused} style={style} onStateChange={({ state }) => setStates((list) => [...list, state])}>
        <p id="overlay">Overlay text</p>
      </SmarterBackgroundVideo>
    </>
  );
};
