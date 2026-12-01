import { FrugalBackgroundPlayer } from '@datocms/frugal-background-player-for-mux/react';
import { WrapperDemo } from './demo';

// A server component renders the second video directly: the wrapper is a client component.
const Page = () => (
  <main>
    <WrapperDemo />
    <div style={{ height: '120vh' }} />
    <FrugalBackgroundPlayer id="below" playbackId="vv01yq8OwZWEmIm01WC9IePqR8fRPg8UMy" style={{ display: 'block', width: '100%', aspectRatio: '16 / 9' }} />
  </main>
);

export default Page;
