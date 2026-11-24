'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import 'unofficial-smart-background-player-for-mux/micro';
import 'unofficial-smart-background-player-for-mux';

const style = { display: 'block', width: '100%', aspectRatio: '16 / 9' };

export const Demo = () => {
  const [isPaused, setIsPaused] = useState(false);
  const [states, setStates] = useState([]);
  const [propStates, setPropStates] = useState([]);
  const hero = useRef(null);
  // After server rendering, React 19 attaches `on<event>` props of custom elements only at the first re-render
  // (react/react#35446). A listener added through a ref hears every event.
  useEffect(() => {
    const element = hero.current;
    const onStateChange = (event) => setStates((list) => [...list, event.detail.state]);
    element.addEventListener('statechange', onStateChange);
    return () => element.removeEventListener('statechange', onStateChange);
  }, []);
  // Stable identity, so no re-render re-attaches it: this shows what the prop alone receives.
  const onPropStateChange = useRef((event) => setPropStates((list) => [...list, event.detail.state])).current;
  return (
    <main>
      <h1>Next.js</h1>
      <Link id="to-other" href="/other">Other page</Link>
      <button id="toggle" onClick={() => setIsPaused((value) => !value)}>Toggle</button>
      <output id="states">{states.join(' ')}</output>
      <output id="prop-states">{propStates.join(' ')}</output>
      <background-player ref={hero} id="hero" playback-id="4qfSFm8jFezaqtPKI6MUo6G9KiF4OKXK" priority paused={isPaused} style={style} onstatechange={onPropStateChange}>
        <p id="overlay">Overlay text</p>
      </background-player>
      <div style={{ height: '120vh' }} />
      <background-player id="below" playback-id="vv01yq8OwZWEmIm01WC9IePqR8fRPg8UMy" style={style} />
    </main>
  );
};
